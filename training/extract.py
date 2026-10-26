"""Extracts landmark sequences from KArSL videos.

Downloads each KArSL archive in JOBS, keeps only the signs in the app's
vocabulary (web/src/lexicon.json), runs MediaPipe Holistic (the same pinned
model the browser uses) on every second frame, and saves one compact .npz
per archive. Archives are deleted after use, so peak disk use
stays around one archive.

Raw 1080p videos are preferred. When Drive refuses one (daily quota), the
dataset's RGB-frames version of the same clips is used instead: 256x256
square crops around the signer, letterboxed into a 16:9 frame so landmark
coordinates have the same geometry as a phone camera's.

    python extract.py                       # every archive in JOBS
    python extract.py karsl171_01_test      # one archive
    MAX_PER_SIGN=8 python extract.py        # cap repetitions per sign
"""

import json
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

# Google Drive file IDs from https://hamzah-luqman.github.io/KArSL/. Each job
# lists its archives in order of preference: raw 1080p video first, then the
# RGB-frame versions of the same clips (separate files, separate quota).
# Raw archives are per range; the KArSL-190/502 frame sets bundle ranges.
JOBS = {
    # KArSL-100 (health, signs 0071-0170)
    'karsl100_01_test': ['1gFWluVR7dDBrfrAr8TwLuHzyrgR5dMPG', '1-ZAaNXNalBTs1SHLMza-tEYWU5YmLm3P'],
    'karsl100_02_test': ['114aZjqlTH-YUulw_IX68encKC2PVHcYp', '1LlwTOQlbd6nA7csLGZ82YnPFf2AqzbWF'],
    'karsl100_03_test': ['1pTcRll-lraIoj0nfdMB_OX45cPm54N-K', '1N_3RrGlp3czhRPIvn1Mumn-a85DKdpCh'],
    'karsl100_01_train': ['1vGVCk1OTR5ZAQ_TYMjc3KLPyKddK8tGC', '1UquUYU7kPQXBcNUnwSF000z-5pEvFP1j'],
    'karsl100_02_train': ['1CQnH4mWgS6JWTgWD3d_jgSHvUwdN8_oi', '1UnrCZxdOim2M5Dcbe-5TAU04iCuobWFr'],
    'karsl100_03_train': ['1DG0rZXwoROBd5Pl-3dqkd7BvsCiLBHlZ', '1PmgG3vu1a2rfxE_NAwuMwFoXflQxQYnL',
                          '1c_bN373Yl7wB011gSZFYXbnSZyrMxndD', '1PRYsJVKqbK5Um0H52QX5ikhkVQlyTO4C'],
    # Numbers and letters (0001-0070)
    'karsl001_01_test': ['1WGmnMWPx0cCpoaAhfJyuEVa4jyLYmQQq', '12JVwwcbO8QuO-QCYF3xnzP6ZreXCTtlq'],
    'karsl001_02_test': ['1o8FfiIjvlbq7msw_Uga39zCX29OvMQxk', '1pkwY5Adz9zBPz0Xy0sqEB1KOiiSMxOKE'],
    'karsl001_03_test': ['1InT6ZHjRoo3Fkoru6Yy6gL8uToGsp_Nb', '1Akfg6GkmWF9m-gCIThRg86Lkz_az4UoY'],
    'karsl001_01_train': ['13Kc0X8elaba7CiSPAj71CSBqYzRCDI5L', '1EWQ2J86AyqKgDKgS2veyKNCGmTauo70s'],
    'karsl001_02_train': ['1BNNNDa0Zzt2ETAziLLZGswKqaW-p_Blm', '1_H2X8MSJxuSRkyVz0KHiPrqFieII6iHw'],
    'karsl001_03_train': ['1UHbneFIjmSR0Em19J3Exh3vGLmFquURX', '1_ncdXY6nmdJZJX5C2vMsHuTljcVbl2Sa'],
    # Everyday words (0171-0502): raw test per range; train from the frame set
    'karsl171_01_test': ['1Iz3j0wlhuo1_j9WeCwGsN01L64TI_JYo', '1vWB8d3yHTpbHcomJzLS2rZ2VxJwp5aiN'],
    'karsl171_02_test': ['14GAOAMOdIhVzQHc0slooy5ZiRj0ZxrFH', '1XGcwUptYIdIRyR0oVW0XAW18MxF-jQ01'],
    'karsl171_03_test': ['1ujZpg8aOye7UrVhPEkNpLBsCfWzW0ps9', '1rmVPQJ82FX55Uwtdww3zrqoYjK3fdSxL'],
    'karsl191_01_test': ['12LcY-_yCygQqqSQ8ec4JlAjwjQRTSVjj'],
    'karsl191_02_test': ['1wwOVdz6EDt6nBGFiSELts_symX4LFttK'],
    'karsl191_03_test': ['1K6XA3285zDlRlKJNxoS4Ls32ljyNEGgr'],
    'karsl301_01_test': ['1l1SAkkrlMsIftfIbXk1V3i6THGg76bVi'],
    'karsl301_02_test': ['183CbDt6zbxlMRCtb7igeohRzq5PVmOET'],
    'karsl301_03_test': ['1txJ68QU02hNZmPFabBRa3elfPryIsg5a'],
    'karsl171_01_train': ['1HoDeKrngVCX8iyYF7sYWO2AzbElOKsA-'],
    'karsl171_02_train': ['1SHuztARtDoc7P0xaJ0kyfghMmv9-jOa0'],
    'karsl171_03_train': ['1e6YprnDf9qw9-9A0i91kFaoG8CiR-Qxj'],
}

# Only signs in the app's vocabulary are extracted from each archive.
LEXICON = ROOT.parent / 'web/src/lexicon.json'
WANTED = sorted(int(i) for i in json.loads(LEXICON.read_text())['signs'])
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
    # Only the first bytes: either the warning page, or the file itself when
    # Drive serves it without one.
    page = subprocess.run(['curl', '-sL', '-r', '0-65535', url], capture_output=True, check=True).stdout
    page = page.decode('utf-8', errors='ignore')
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


def run(name):
    out = DATA / f'{name}.npz'
    if out.exists():
        print(f'skip {out.name}')
        return
    work = WORK / name
    archive = WORK / f'{name}.7z'
    WORK.mkdir(parents=True, exist_ok=True)
    if not work.exists():
        if not archive.exists():
            ids = JOBS[name]
            for i, file_id in enumerate(ids):
                try:
                    download(file_id, archive)
                    break
                except QuotaError:
                    print(f'{name}: archive {i + 1}/{len(ids)} refused by Drive', flush=True)
                    if i == len(ids) - 1:
                        raise
        # Extract only the wanted signs' folders.
        patterns = [f'-ir!{i:04d}/*' for i in WANTED]
        subprocess.run(['7z', 'x', '-y', f'-o{work}', str(archive), *patterns],
                       check=True, stdout=subprocess.DEVNULL)
        archive.unlink()

    videos = [v for v in clips(work) if v.parent.name.isdigit() and int(v.parent.name) in WANTED
              or v.parent.parent.name.isdigit() and int(v.parent.parent.name) in WANTED]
    if not videos:
        print(f'{name}: no wanted signs in this archive', flush=True)
        shutil.rmtree(work)
        return
    t = time.time()
    with Pool(os.cpu_count()) as pool:
        results = []
        for n, r in enumerate(pool.imap_unordered(extract_video, videos, chunksize=4), 1):
            results.append(r)
            if n % 200 == 0:
                print(f'{name}: {n}/{len(videos)} ({time.time() - t:.0f}s)', flush=True)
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
    print(f'wrote {out.name}: {len(results)} clips in {time.time() - t:.0f}s', flush=True)


if __name__ == '__main__':
    names = sys.argv[1:] or list(JOBS)
    # Archives Drive refuses (quota) are retried once after the others.
    for attempt in range(2):
        refused = []
        for name in names:
            try:
                run(name)
            except (QuotaError, subprocess.CalledProcessError) as e:
                print(f'{name}: {e!r}, retrying later', flush=True)
                refused.append(name)
        if not refused:
            break
        names = refused
    if refused:
        sys.exit(f'still refused: {refused}; run again later (Drive quotas reset within 24h)')
