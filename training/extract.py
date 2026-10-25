"""Extracts landmark sequences from KArSL videos.

Downloads each signer's KArSL-100 archive, runs MediaPipe Holistic (the same
pinned model the browser uses) on every second frame, and saves one compact
.npz per signer and split. Archives are deleted after use, so peak disk use
stays around one archive.

Raw 1080p videos are preferred. When Drive refuses one (daily quota), the
dataset's RGB-frames version of the same clips is used instead: 256x256
square crops around the signer, letterboxed into a 16:9 frame so landmark
coordinates have the same geometry as a phone camera's.

    python extract.py              # all signers and splits
    python extract.py 01 train     # one archive
    MAX_PER_SIGN=24 python extract.py   # cap repetitions per sign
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
    ('02', 'test'): '114aZjqlTH-YUulw_IX68encKC2PVHcYp',
    ('03', 'test'): '1pTcRll-lraIoj0nfdMB_OX45cPm54N-K',
    ('01', 'train'): '1vGVCk1OTR5ZAQ_TYMjc3KLPyKddK8tGC',
    ('02', 'train'): '1CQnH4mWgS6JWTgWD3d_jgSHvUwdN8_oi',
    ('03', 'train'): '1DG0rZXwoROBd5Pl-3dqkd7BvsCiLBHlZ',
}

# Same clips as RGB frames (separate Drive files, separate quota). The
# KArSL-190 and KArSL-502 frame sets carry the same 0071-0170 archive under
# their own IDs, so they serve as further fallbacks.
FRAME_ARCHIVES = {
    ('01', 'test'): ['1-ZAaNXNalBTs1SHLMza-tEYWU5YmLm3P'],
    ('02', 'test'): ['1LlwTOQlbd6nA7csLGZ82YnPFf2AqzbWF'],
    ('03', 'test'): ['1N_3RrGlp3czhRPIvn1Mumn-a85DKdpCh'],
    ('01', 'train'): ['1UquUYU7kPQXBcNUnwSF000z-5pEvFP1j'],
    ('02', 'train'): ['1UnrCZxdOim2M5Dcbe-5TAU04iCuobWFr'],
    ('03', 'train'): [
        '1PmgG3vu1a2rfxE_NAwuMwFoXflQxQYnL',
        '1c_bN373Yl7wB011gSZFYXbnSZyrMxndD',  # KArSL-190
        '1PRYsJVKqbK5Um0H52QX5ikhkVQlyTO4C',  # KArSL-502
    ],
}
MAX_PER_SIGN = int(os.environ.get('MAX_PER_SIGN', '0'))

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
    # Drive answers an HTML page instead of the file when its daily
    # download quota for that file is used up.
    with open(tmp, 'rb') as f:
        if f.read(6) != b"7z\xbc\xaf'\x1c":
            tmp.unlink()
            raise QuotaError(file_id)
    tmp.rename(dest)


class QuotaError(Exception):
    pass


def extract_video(path):
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision

    options = vision.HolisticLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=str(MODEL)),
        running_mode=vision.RunningMode.VIDEO,
    )
    frames = []
    with vision.HolisticLandmarker.create_from_options(options) as landmarker:
        for i, frame in enumerate(read_frames(path)):
            if i % FRAME_STEP:
                continue
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            result = landmarker.detect_for_video(image, int(i * 1000 / 30))
            frames.append(frame_vector(result))
    seq = np.stack(frames) if frames else np.zeros((0, FRAME_DIM), np.float32)
    return path.parent.name, path.name, seq.astype(np.float16)


def read_frames(path):
    """Yields 1280x720 BGR frames from a video file or a folder of JPEGs."""
    if path.is_dir():
        w, h = SIZE
        for jpg in sorted(path.glob('*.jpg')):
            square = cv2.resize(cv2.imread(str(jpg)), (h, h))
            canvas = np.zeros((h, w, 3), np.uint8)
            x = (w - h) // 2
            canvas[:, x:x + h] = square
            yield canvas
        return
    cap = cv2.VideoCapture(str(path))
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        yield cv2.resize(frame, SIZE)
    cap.release()


def clips(work):
    """Video files, or frame folders, capped at MAX_PER_SIGN per sign."""
    items = sorted(work.rglob('*.mp4')) or sorted({p.parent for p in work.rglob('*.jpg')})
    if MAX_PER_SIGN:
        per_sign = {}
        for p in items:
            per_sign.setdefault(p.parent.name, []).append(p)
        items = [p for ps in per_sign.values() for p in ps[:MAX_PER_SIGN]]
    return items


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
            try:
                download(ARCHIVES[(signer, split)], archive)
            except QuotaError:
                print(f'{signer}/{split}: raw videos refused, using RGB frames', flush=True)
                for i, file_id in enumerate(FRAME_ARCHIVES[(signer, split)]):
                    try:
                        download(file_id, archive)
                        break
                    except QuotaError:
                        if i == len(FRAME_ARCHIVES[(signer, split)]) - 1:
                            raise
        subprocess.run(['7z', 'x', '-y', f'-o{work}', str(archive)], check=True, stdout=subprocess.DEVNULL)
        archive.unlink()

    videos = clips(work)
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
    # Archives Drive refuses (quota) are retried once after the others.
    for attempt in range(2):
        refused = []
        for signer, split in keys:
            try:
                run(signer, split)
            except QuotaError:
                print(f'quota: {signer}/{split} refused by Drive, retrying later', flush=True)
                refused.append((signer, split))
        if not refused:
            break
        keys = refused
    if refused:
        sys.exit(f'still refused: {refused}; run again later (Drive quotas reset within 24h)')
