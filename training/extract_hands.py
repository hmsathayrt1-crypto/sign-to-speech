"""Extracts hand landmarks from the ArASL2018 alphabet photos.

ArASL2018 (Latif et al., Mendeley Data y7pckrw6z2, CC BY 4.0) has 54K
64x64 photos of the 32 static Arabic letter handshapes. Each photo is a
tight crop around the hand; MediaPipe's palm detector needs some context,
so photos are upscaled and padded with their own border first.

The same pinned Hand Landmarker model the browser uses is run on each photo.
Saves data/arasl.npz with raw landmarks (21x3, x/y/z scaled by image width,
like web/src/handshape.js does), the letter, and MediaPipe's handedness.

    python extract_hands.py /path/to/ArASL_Database_54K_Final
"""

import os
import sys
from multiprocessing import Pool
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent
MODEL = ROOT.parent / 'web/public/mediapipe/hand_landmarker.task'

# ArASL folder -> letter (checked against the dataset's Signs_32_New.png).
LETTERS = {
    'aleff': 'ا', 'bb': 'ب', 'taa': 'ت', 'thaa': 'ث', 'jeem': 'ج', 'haa': 'ح', 'khaa': 'خ',
    'dal': 'د', 'thal': 'ذ', 'ra': 'ر', 'zay': 'ز', 'seen': 'س', 'sheen': 'ش', 'saad': 'ص',
    'dhad': 'ض', 'ta': 'ط', 'dha': 'ظ', 'ain': 'ع', 'ghain': 'غ', 'fa': 'ف', 'gaaf': 'ق',
    'kaaf': 'ك', 'laam': 'ل', 'meem': 'م', 'nun': 'ن', 'ha': 'ه', 'waw': 'و', 'ya': 'ي',
    'yaa': 'ى', 'toot': 'ة', 'al': 'ال', 'la': 'لا',
}

# Upscale and padding tried in turn until a hand is found.
VIEWS = [(128, 160), (112, 128), (96, 144)]

_landmarker = None


def landmarker():
    global _landmarker
    if _landmarker is None:
        from mediapipe.tasks.python import BaseOptions, vision
        _landmarker = vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(MODEL)), num_hands=1,
            min_hand_detection_confidence=0.1, min_hand_presence_confidence=0.1))
    return _landmarker


def extract(path):
    import mediapipe as mp
    src = cv2.imread(str(path))
    if src is None:
        return None
    for size, pad in VIEWS:
        im = cv2.resize(src, (size, size), interpolation=cv2.INTER_CUBIC)
        im = cv2.copyMakeBorder(im, pad, pad, pad, pad, cv2.BORDER_REPLICATE)
        r = landmarker().detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(im, cv2.COLOR_BGR2RGB)))
        if r.hand_landmarks:
            pts = np.array([[p.x, p.y, p.z] for p in r.hand_landmarks[0]], np.float32)  # square image
            right = r.handedness[0][0].category_name == 'Right'
            return path.parent.name, pts, right
    return None


def main(src):
    files = sorted(p for p in Path(src).glob('*/*') if p.parent.name in LETTERS)
    with Pool(int(os.environ.get('WORKERS', os.cpu_count()))) as pool:
        out = [r for r in pool.imap(extract, files, chunksize=64) if r]
    print(f'hands found in {len(out)}/{len(files)} photos')
    names = sorted(LETTERS)
    np.savez_compressed(
        ROOT / 'data/arasl.npz',
        points=np.stack([r[1] for r in out]),
        label=np.array([names.index(r[0]) for r in out], np.int16),
        right=np.array([r[2] for r in out]),
        letters=np.array([LETTERS[n] for n in names]),
    )


if __name__ == '__main__':
    main(sys.argv[1])
