"""Builds the dictionary animations (web/public/guide/signs.json).

For each sign, picks the clearest raw-video clip (hands tracked the most and
recognized most confidently by the current model), normalizes it to the
signer's shoulders, fills short tracking gaps, and stores upper-body and
hand points as small integers. The browser draws them as a looping
skeleton, so the guide shows the real movement without anyone's face.

    python make_guide.py
"""

import json
from pathlib import Path

import numpy as np
import onnxruntime as ort

from features import LHAND_SLICE, POSE_SLICE, RHAND_SLICE
from train import CLASS_OF, DATA, SIGNERS, resample, trim

ROOT = Path(__file__).resolve().parent
WEB = ROOT.parent / 'web'
OUT = WEB / 'public/guide/signs.json'

POSE_POINTS = list(range(17))  # face marks, shoulders, elbows, wrists, hands
SCALE = 100  # one shoulder width = 100 units


def clips():
    """Yields (sign_id, source, sequence) from the raw-video test splits."""
    for path in sorted(DATA.glob('karsl*_*_test.npz')):
        d = np.load(path)
        frames = d['frames'].astype(np.float32)
        offsets = np.concatenate([[0], np.cumsum(d['lengths'])])
        for i, sign in enumerate(d['sign_id']):
            yield int(sign), path.stem, trim(frames[offsets[i]:offsets[i + 1]])


def fill_gaps(hand):
    """Linearly interpolates frames where a hand was not tracked."""
    present = np.abs(hand).sum(axis=(1, 2)) > 0
    if present.sum() < 2:
        return hand if present.any() else None
    idx = np.flatnonzero(present)
    out = hand.copy()
    for p in range(hand.shape[1]):
        for c in range(hand.shape[2]):
            out[:, p, c] = np.interp(np.arange(len(hand)), idx, hand[idx, p, c])
    return out


def encode(seq):
    n = len(seq)
    pose = seq[:, POSE_SLICE].reshape(n, 33, 4)[:, :, :2]
    sl, sr = pose[:, 11], pose[:, 12]
    centre = ((sl + sr) / 2).mean(0)
    width = np.linalg.norm(sl - sr, axis=-1).mean()
    norm = lambda p: np.round((p - centre) / width * SCALE).astype(int)
    rhand = fill_gaps(seq[:, RHAND_SLICE].reshape(n, 21, 3)[:, :, :2])
    lhand = fill_gaps(seq[:, LHAND_SLICE].reshape(n, 21, 3)[:, :, :2])
    flat = lambda a: [row.flatten().tolist() for row in a]
    return {
        'pose': flat(norm(pose[:, POSE_POINTS])),
        'right': flat(norm(rhand)) if rhand is not None else None,
        'left': flat(norm(lhand)) if lhand is not None else None,
    }


def main():
    session = ort.InferenceSession(str(WEB / 'public/model/sign.onnx'))
    best = {}
    for sign, signer, seq in clips():
        if len(seq) < 8:
            continue
        hands = (seq[:, RHAND_SLICE.start] != 0).mean()
        if sign not in CLASS_OF:
            continue
        prob = session.run(None, {'frames': resample(seq)[None]})[0][0][CLASS_OF[sign]]
        score = prob + hands
        if score > best.get(sign, (-1,))[0]:
            best[sign] = (score, seq)
    signs = {str(sign): encode(seq) for sign, (_, seq) in sorted(best.items())}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({'fps': 15, 'scale': SCALE, 'signs': signs}, separators=(',', ':')))
    print(f'{len(signs)} signs → {OUT} ({OUT.stat().st_size // 1024} KB)')


if __name__ == '__main__':
    main()
