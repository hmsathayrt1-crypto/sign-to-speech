"""Trains the letter classifier on ArASL2018 hand landmarks and exports ONNX.

    python train_hands.py eval     # hold out 20% of photos, report accuracy
    python train_hands.py final    # train on everything, export ../web/public/model/letters.{bin,json}

Also writes ../web/public/guide/letters.json: one typical hand per letter
(the photo closest to the class mean) for the dictionary drawings.

The browser computes the same 63 features (handshape.js) and runs the
network itself (handreader.js), so no ONNX runtime is needed for letters.
"""

import json
import sys
from pathlib import Path

import numpy as np
import torch
from torch import nn

from handshape import HAND_DIM, hand_features

ROOT = Path(__file__).resolve().parent
OUT = ROOT.parent / 'web/public/model'
GUIDE = ROOT.parent / 'web/public/guide'

torch.set_num_threads(4)
torch.manual_seed(0)
rng = np.random.default_rng(0)


def load():
    d = np.load(ROOT / 'data/arasl.npz')
    return d['points'], d['right'], d['label'].astype(np.int64), list(d['letters'])


def augment(points, right):
    """Random viewpoint, tilt, and noise on raw points; sometimes the wrong hand."""
    n = len(points)
    p = points - points[:, :1]
    a = rng.uniform(-0.35, 0.35, n)   # roll in the image plane
    b = rng.uniform(-0.45, 0.45, n)   # turn around the vertical axis
    c = rng.uniform(-0.3, 0.3, n)     # tilt toward the camera
    ca, sa, cb, sb, cc, sc = np.cos(a), np.sin(a), np.cos(b), np.sin(b), np.cos(c), np.sin(c)
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    x, y = ca[:, None] * x - sa[:, None] * y, sa[:, None] * x + ca[:, None] * y
    x, z = cb[:, None] * x + sb[:, None] * z, -sb[:, None] * x + cb[:, None] * z
    y, z = cc[:, None] * y - sc[:, None] * z, sc[:, None] * y + cc[:, None] * z
    size = np.linalg.norm(p[:, 9, :2], axis=1)[:, None, None]
    p = np.stack([x, y, z], -1) + rng.normal(0, 0.04, p.shape) * size
    flip = rng.random(n) < 0.1
    p[flip, :, 0] *= -1
    return p, right ^ flip


def featurize(points, right):
    return np.stack([hand_features(p, r) for p, r in zip(points, right)]).astype(np.float32)


class LetterNet(nn.Module):
    def __init__(self, n_classes):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(HAND_DIM, 256), nn.GELU(), nn.Dropout(0.2),
            nn.Linear(256, 256), nn.GELU(), nn.Dropout(0.2),
            nn.Linear(256, n_classes),
        )

    def forward(self, x):
        return self.net(x)


def fit(points, right, labels, n_classes, epochs=60):
    net = LetterNet(n_classes)
    opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-3)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, 3e-3, total_steps=epochs * (len(labels) // 256 + 1))
    y_all = torch.from_numpy(labels)
    for epoch in range(epochs):
        net.train()
        p, r = augment(points, right)
        x_all = torch.from_numpy(featurize(p, r))
        order = torch.randperm(len(labels))
        for i in range(0, len(order), 256):
            idx = order[i:i + 256]
            loss = nn.functional.cross_entropy(net(x_all[idx]), y_all[idx], label_smoothing=0.05)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
        if epoch % 10 == 9:
            print(f'epoch {epoch + 1}: loss {loss.item():.3f}', flush=True)
    return net.eval()


def accuracy(net, points, right, labels):
    with torch.no_grad():
        pred = net(torch.from_numpy(featurize(points, right))).argmax(1).numpy()
    return (pred == labels).mean(), pred


def evaluate():
    points, right, labels, letters = load()
    test = rng.random(len(labels)) < 0.2
    net = fit(points[~test], right[~test], labels[~test], len(letters))
    acc, pred = accuracy(net, points[test], right[test], labels[test])
    print(f'held-out accuracy: {acc:.3f} on {test.sum()} photos')
    # Also on mirrored photos (the other hand) and turned photos.
    mp = points[test].copy()
    mp[..., 0] *= -1
    print(f'mirrored (other hand): {accuracy(net, mp, ~right[test], labels[test])[0]:.3f}')
    for i, l in enumerate(letters):
        m = labels[test] == i
        print(f'  {l}: {(pred[m] == i).mean():.2f}', end='')
    print()


def export(net, letters):
    """Writes the weights as raw float32 (letters.bin) for a plain-JS forward pass."""
    OUT.mkdir(parents=True, exist_ok=True)
    linears = [m for m in net.net if isinstance(m, nn.Linear)]
    blob = np.concatenate([np.concatenate([m.weight.detach().numpy().ravel(), m.bias.detach().numpy()])
                           for m in linears]).astype('<f4')
    (OUT / 'letters.bin').write_bytes(blob.tobytes())
    meta = {'letters': letters, 'layers': [[m.in_features, m.out_features] for m in linears]}
    (OUT / 'letters.json').write_text(json.dumps(meta, ensure_ascii=False))
    print(f'exported {OUT / "letters.bin"} ({blob.nbytes // 1024} KB) with {len(letters)} letters')


def typical_hands(points, right, labels, letters):
    """The photo nearest each letter's mean shape, as canonical right-hand points."""
    out = {}
    feats = featurize(points, right)
    for i, l in enumerate(letters):
        f = feats[labels == i]
        best = f[np.argmin(np.linalg.norm(f - np.median(f, 0), axis=1))]
        out[l] = np.round(best.reshape(21, 3)[:, :2], 3).tolist()
    GUIDE.mkdir(parents=True, exist_ok=True)
    (GUIDE / 'letters.json').write_text(json.dumps(out, ensure_ascii=False))
    print(f'wrote {GUIDE / "letters.json"}')


def final():
    points, right, labels, letters = load()
    net = fit(points, right, labels, len(letters))
    export(net, letters)
    typical_hands(points, right, labels, letters)


if __name__ == '__main__':
    {'eval': evaluate, 'final': final}[sys.argv[1] if len(sys.argv) > 1 else 'eval']()
