"""Extracts landmark sequences from KArSL videos.

Downloads each signer's KArSL-100 raw-video archive, runs MediaPipe Holistic
(the same pinned model the browser uses) on every second frame, and saves one
compact .npz per signer and split. Raw videos are deleted after use, so peak
disk use stays around one archive.

    python extract.py              # all signers and splits
    python extract.py 01 train     # one archive
"""

import os
import re
import shutil
import subprocess
import sys
import time
from multiprocessing import Pool
from pathlib import Path

import cv2
import numpy as np

from features import FRAME_DIM, frame_vector

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
WORK = Path(os.environ.get('KARSL_WORK', '/tmp/karsl-work'))
MODEL = ROOT.parent / 'web/public/mediapipe/holistic_landmarker.task'

# Google Drive file IDs of the KArSL-100 raw videos (signs 0071-0170), from
# https://hamzah-luqman.github.io/KArSL/
ARCHIVES = {
    ('01', 'test'): '1gFWluVR7dDBrfrAr8TwLuHzyrgR5dMPG',
    ('01', 'train'): '1vGVCk1OTR5ZAQ_TYMjc3KLPyKddK8tGC',
    ('02', 'train'): '1CQnH4mWgS6JWTgWD3d_jgSHvUwdN8_oi',
    ('02', 'test'): '114aZjqlTH-YUulw_IX68encKC2PVHcYp',
    ('03', 'train'): '1DG0rZXwoROBd5Pl-3dqkd7BvsCiLBHlZ',
    ('03', 'test'): '1pTcRll-lraIoj0nfdMB_OX45cPm54N-K',
}

# KArSL records at 30 fps; we keep 15 fps, close to what phones manage live.
FRAME_STEP = 2
# Match the browser's camera resolution.
SIZE = (1280, 720)


def download(file_id, dest):
    """Downloads a large public Drive file past the virus-scan page.

    gdown is refused on these files ("too many users"), while the direct
    usercontent endpoint with the page's confirm token still serves them.
    """
    url = f'https://drive.usercontent.google.com/download?id={file_id}&export=download'
    page = subprocess.run(['curl', '-sL', url], capture_output=True, text=True, check=True).stdout
    match = re.search(r'name="uuid" value="([^"]+)"', page)
    if match:
        url += f'&confirm=t&uuid={match.group(1)}'
    tmp = dest.with_suffix('.part')
    subprocess.run(['curl', '-sSL', '--retry', '5', '-C', '-', '-o', str(tmp), url], check=True)
    tmp.rename(dest)


def extract_video(path):
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision

    options = vision.HolisticLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=str(MODEL)),
        running_mode=vision.RunningMode.VIDEO,
    )
    frames = []
    with vision.HolisticLandmarker.create_from_options(options) as landmarker:
        cap = cv2.VideoCapture(str(path))
        i = 0
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            if i % FRAME_STEP == 0:
                rgb = cv2.cvtColor(cv2.resize(frame, SIZE), cv2.COLOR_BGR2RGB)
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                result = landmarker.detect_for_video(image, int(i * 1000 / 30))
                frames.append(frame_vector(result))
            i += 1
        cap.release()
    seq = np.stack(frames) if frames else np.zeros((0, FRAME_DIM), np.float32)
    return path.parent.name, path.name, seq.astype(np.float16)


def run(signer, split):
    out = DATA / f'karsl100_{signer}_{split}.npz'
    if out.exists():
        print(f'skip {out.name}')
        return
    work = WORK / f'{signer}_{split}'
    archive = WORK / f'{signer}_{split}.7z'
    WORK.mkdir(parents=True, exist_ok=True)
    if not work.exists():
        if not archive.exists():
            download(ARCHIVES[(signer, split)], archive)
        subprocess.run(['7z', 'x', '-y', f'-o{work}', str(archive)], check=True, stdout=subprocess.DEVNULL)
        archive.unlink()

    videos = sorted(work.rglob('*.mp4'))
    t = time.time()
    with Pool(os.cpu_count()) as pool:
        results = []
        for n, r in enumerate(pool.imap_unordered(extract_video, videos, chunksize=4), 1):
            results.append(r)
            if n % 200 == 0:
                print(f'{signer}/{split}: {n}/{len(videos)} ({time.time() - t:.0f}s)', flush=True)
    results.sort(key=lambda r: (r[0], r[1]))

    DATA.mkdir(exist_ok=True)
    np.savez_compressed(
        out,
        sign_id=np.array([int(r[0]) for r in results], np.int16),
        name=np.array([r[1] for r in results]),
        lengths=np.array([len(r[2]) for r in results], np.int32),
        frames=np.concatenate([r[2] for r in results]),
    )
    shutil.rmtree(work)
    print(f'wrote {out.name}: {len(results)} videos in {time.time() - t:.0f}s', flush=True)


if __name__ == '__main__':
    keys = [tuple(sys.argv[1:3])] if len(sys.argv) >= 3 else list(ARCHIVES)
    for signer, split in keys:
        run(signer, split)
