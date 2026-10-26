"""Trains the sign classifier on extracted KArSL landmarks and exports ONNX.

    python train.py eval      # leave-one-signer-out: 3 folds, report accuracy
    python train.py final     # train on all signers, export ../web/public/model/

The model includes its own normalization, so the browser feeds it raw frame
vectors (features.py layout) resampled to SEQ_LEN frames.
"""

import json
import math
import sys
import time
from pathlib import Path

import numpy as np
import torch
from torch import nn

from features import FACE_SLICE, FRAME_DIM, LHAND_SLICE, POSE_SLICE, RHAND_SLICE

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
OUT = ROOT.parent / 'web/public/model'
SIGNERS = ['01', '02', '03']
SEQ_LEN = 32
LEXICON = ROOT.parent / 'web/src/lexicon.json'


def class_ids():
    """Model classes: lexicon signs that have extracted data, sorted by id."""
    wanted = {int(i) for i in json.loads(LEXICON.read_text())['signs']}
    have = set()
    for path in DATA.glob('karsl*_*_*.npz'):
        have |= set(np.load(path)['sign_id'].tolist())
    return sorted(wanted & have)


CLASS_IDS = class_ids()
CLASS_OF = {sign: i for i, sign in enumerate(CLASS_IDS)}
N_CLASSES = len(CLASS_IDS)

torch.set_num_threads(4)


# ---------- data ----------

def load(signer):
    """Returns (sequences, labels) for one signer, train and test splits."""
    seqs, labels = [], []
    for path in sorted(DATA.glob(f'karsl*_{signer}_*.npz')):
        d = np.load(path)
        frames, offsets = d['frames'], np.concatenate([[0], np.cumsum(d['lengths'])])
        for i, sign in enumerate(d['sign_id']):
            seq = trim(frames[offsets[i]:offsets[i + 1]].astype(np.float32))
            if len(seq) >= 4 and int(sign) in CLASS_OF:
                seqs.append(seq)
                labels.append(CLASS_OF[int(sign)])
    return seqs, labels


# A hand is "signing" when its wrist is above this many shoulder widths
# below the shoulder line. Same rule as isSigning() in web/src/recognizer.js.
REST_FACTOR = 1.3


def signing_mask(seq):
    pose = seq[:, POSE_SLICE].reshape(len(seq), 33, 4)
    sl, sr = pose[:, 11, :2], pose[:, 12, :2]
    has_pose = (np.abs(sl).sum(-1) + np.abs(sr).sum(-1)) > 0
    rest = (sl[:, 1] + sr[:, 1]) / 2 + np.linalg.norm(sl - sr, axis=-1) * REST_FACTOR
    mask = np.zeros(len(seq), bool)
    for sl_hand in (RHAND_SLICE, LHAND_SLICE):
        wx, wy = seq[:, sl_hand.start], seq[:, sl_hand.start + 1]
        present = (wx != 0) | (wy != 0)
        mask |= present & (~has_pose | (wy < rest))
    return mask


def trim(seq):
    """Keeps first-to-last signing frame, as the browser's segmenter does."""
    active = np.flatnonzero(signing_mask(seq))
    if len(active) < 4:
        return seq
    return seq[active[0]:active[-1] + 1]


def resample(seq, length=SEQ_LEN):
    """Nearest-frame resampling; never blends a frame with a missing hand.

    Batches uses the same rule; web/src/recognizer.js mirrors it exactly.
    """
    idx = np.round(np.linspace(0, len(seq) - 1, length)).astype(int)
    return seq[idx]


# x/y columns of every landmark in a frame vector (pose has 4 values per
# point, the rest 3); used to rotate and scale all points together.
def _xy_columns():
    cols = []
    for sl, step in ((POSE_SLICE, 4), (RHAND_SLICE, 3), (LHAND_SLICE, 3), (FACE_SLICE, 3)):
        for p in range(sl.start, sl.stop, step):
            cols.append((p, p + 1))
    return np.array(cols)


XY = _xy_columns()


class Batches:
    """Yields [B, SEQ_LEN, FRAME_DIM] batches; augmentation runs batched.

    Training batches get a random temporal crop (80-100%) and speed, a small
    rotation and scale of all points, jitter, and occasional dropped hands,
    since live tracking loses a hand for a frame or two.
    """

    def __init__(self, seqs, labels, train, batch=128, seed=0):
        self.lengths = np.array([len(s) for s in seqs])
        self.padded = np.zeros((len(seqs), self.lengths.max(), FRAME_DIM), np.float32)
        for i, s in enumerate(seqs):
            self.padded[i, :len(s)] = s
        self.labels, self.train, self.batch = np.array(labels), train, batch
        self.rng = np.random.default_rng(seed)

    def __len__(self):
        return len(self.labels)

    def _indices(self, lengths):
        if self.train:
            span = np.maximum(4, (lengths * self.rng.uniform(0.8, 1.0, len(lengths))).astype(int))
            span = np.minimum(span, lengths)
            start = (self.rng.random(len(lengths)) * (lengths - span + 1)).astype(int)
        else:
            span, start = lengths, np.zeros_like(lengths)
        grid = np.linspace(0, 1, SEQ_LEN)
        return start[:, None] + np.round(grid[None] * (span[:, None] - 1)).astype(int)

    def __iter__(self):
        n = len(self.labels)
        order = self.rng.permutation(n) if self.train else np.arange(n)
        for i in range(0, n, self.batch):
            ids = order[i:i + self.batch]
            idx = self._indices(self.lengths[ids])
            x = self.padded[ids[:, None], idx]  # [B, SEQ_LEN, FRAME_DIM]
            if self.train:
                x = self._augment(x)
            yield torch.from_numpy(x), torch.from_numpy(self.labels[ids])

    def _augment(self, x):
        b = len(x)
        x = x.copy()
        angle = np.radians(self.rng.uniform(-12, 12, b))
        scale = self.rng.uniform(0.85, 1.15, b)
        cos, sin = (np.cos(angle) * scale)[:, None, None], (np.sin(angle) * scale)[:, None, None]
        px, py = x[..., XY[:, 0]], x[..., XY[:, 1]]
        present = (px != 0) | (py != 0)
        cx, cy = px - 0.5, py - 0.5
        nx = cx * cos - cy * sin + 0.5 + self.rng.normal(0, 0.003, px.shape)
        ny = cx * sin + cy * cos + 0.5 + self.rng.normal(0, 0.003, py.shape)
        x[..., XY[:, 0]] = np.where(present, nx, 0)
        x[..., XY[:, 1]] = np.where(present, ny, 0)
        drop = (self.rng.random((b, 1)) < 0.5) & (self.rng.random((b, SEQ_LEN)) < 0.08)
        x[drop, RHAND_SLICE.start:LHAND_SLICE.stop] = 0
        return x.astype(np.float32)


# ---------- model ----------

UPPER_POSE = list(range(25))
SHOULDER_L, SHOULDER_R = 11, 12


class Normalize(nn.Module):
    """Raw frame vectors → translation/scale-invariant features.

    Body points are centred on the shoulders and scaled by shoulder width;
    each hand is also expressed relative to its own wrist and size, which
    carries the handshape independently of where the hand is.
    """

    def forward(self, x):  # x: [B, T, FRAME_DIM]
        b, t, _ = x.shape
        pose = x[..., POSE_SLICE].reshape(b, t, 33, 4)[..., :3]
        rhand = x[..., RHAND_SLICE].reshape(b, t, 21, 3)
        lhand = x[..., LHAND_SLICE].reshape(b, t, 21, 3)
        face = x[..., FACE_SLICE].reshape(b, t, -1, 3)

        sl, sr = pose[:, :, SHOULDER_L, :2], pose[:, :, SHOULDER_R, :2]
        # Use the clip's mean shoulder frame (over frames with a pose) so the
        # signer's own movement is kept but camera framing is removed.
        has_pose = (sl.abs().sum(-1) > 0).float().unsqueeze(-1)  # [B, T, 1]
        n = has_pose.sum(1).clamp(min=1)  # [B, 1]
        centre = (((sl + sr) / 2) * has_pose).sum(1) / n  # [B, 2]
        width = (torch.linalg.norm(sl - sr, dim=-1, keepdim=True) * has_pose).sum(1) / n
        centre = centre[:, None, None, :]  # [B, 1, 1, 2]
        width = width.clamp(min=0.05)[:, :, None]  # [B, 1, 1]

        def body(p):
            present = (p.abs().sum(-1, keepdim=True) > 0).float()
            return (p[..., :2] - centre) / width.unsqueeze(-1) * present, present

        def local(h):
            present = (h.abs().sum(-1, keepdim=True) > 0).float()
            wrist = h[:, :, :1]
            size = torch.linalg.norm(h[:, :, 9] - h[:, :, 0], dim=-1).clamp(min=1e-3)
            return (h - wrist) / size[..., None, None] * present, present[:, :, 0]

        pose_f, _ = body(pose[:, :, UPPER_POSE])
        rh_body, _ = body(rhand)
        lh_body, _ = body(lhand)
        face_f, _ = body(face)
        rh_local, rh_on = local(rhand)
        lh_local, lh_on = local(lhand)
        feats = [pose_f, rh_body, lh_body, face_f, rh_local, lh_local]
        out = torch.cat([f.reshape(b, t, -1) for f in feats] + [rh_on, lh_on], -1)
        return out


FEAT_DIM = 25 * 2 + 21 * 2 * 2 + 40 * 2 + 21 * 3 * 2 + 2  # 342


class Block(nn.Module):
    def __init__(self, dim, kernel=5, dropout=0.15):
        super().__init__()
        self.conv = nn.Conv1d(dim, dim, kernel, padding=kernel // 2, groups=dim)
        self.norm = nn.BatchNorm1d(dim)
        self.mix = nn.Sequential(nn.Conv1d(dim, dim * 2, 1), nn.GELU(), nn.Dropout(dropout), nn.Conv1d(dim * 2, dim, 1))

    def forward(self, x):
        return x + self.mix(self.norm(self.conv(x)))


class SignNet(nn.Module):
    def __init__(self, dim=192, depth=4, n_classes=N_CLASSES):
        super().__init__()
        self.normalize = Normalize()
        self.embed = nn.Sequential(nn.Linear(FEAT_DIM, dim), nn.LayerNorm(dim), nn.GELU(), nn.Dropout(0.1))
        self.blocks = nn.Sequential(*[Block(dim) for _ in range(depth)])
        self.head = nn.Sequential(nn.Dropout(0.3), nn.Linear(dim * 2, n_classes))

    def forward(self, x):
        h = self.embed(self.normalize(x)).transpose(1, 2)  # [B, dim, T]
        h = self.blocks(h)
        pooled = torch.cat([h.mean(-1), h.amax(-1)], -1)
        return self.head(pooled)


class Exported(nn.Module):
    """Adds softmax so the browser gets probabilities directly."""

    def __init__(self, net):
        super().__init__()
        self.net = net

    def forward(self, frames):
        return torch.softmax(self.net(frames), -1)


# ---------- training ----------

def evaluate(net, seqs, labels):
    net.eval()
    correct = top5 = 0
    with torch.no_grad():
        for x, y in Batches(seqs, labels, train=False, batch=512):
            logits = net(x)
            correct += (logits.argmax(-1) == y).sum().item()
            top5 += (logits.topk(5, -1).indices == y[:, None]).any(-1).sum().item()
    return correct / len(seqs), top5 / len(seqs)


def fit(train_seqs, train_labels, epochs=40, test=None, seed=0):
    torch.manual_seed(seed)
    net = SignNet()
    opt = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=0.05)
    steps = epochs * math.ceil(len(train_seqs) / 128)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=2e-3, total_steps=steps, pct_start=0.1)
    loss_fn = nn.CrossEntropyLoss(label_smoothing=0.1)
    batches = Batches(train_seqs, train_labels, train=True, seed=seed)
    for epoch in range(epochs):
        net.train()
        t, total = time.time(), 0.0
        for x, y in batches:
            loss = loss_fn(net(x), y)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            total += loss.item() * len(y)
        line = f'epoch {epoch + 1:2d} loss {total / len(train_seqs):.3f} ({time.time() - t:.0f}s)'
        if test and (epoch + 1) % 10 == 0:
            acc, acc5 = evaluate(net, *test)
            line += f'  test acc {acc:.3f} top5 {acc5:.3f}'
        print(line, flush=True)
    return net


def leave_one_signer_out():
    data = {s: load(s) for s in SIGNERS}
    results = {}
    for held in SIGNERS:
        train_seqs, train_labels = [], []
        for s in SIGNERS:
            if s != held:
                train_seqs += data[s][0]
                train_labels += data[s][1]
        if not data[held][0] or not train_seqs:
            print(f'skip fold {held}: missing data')
            continue
        print(f'--- held-out signer {held}: train {len(train_seqs)}, test {len(data[held][0])}')
        net = fit(train_seqs, train_labels, test=data[held])
        results[held] = evaluate(net, *data[held])
    print(json.dumps({k: {'top1': round(a, 4), 'top5': round(b, 4)} for k, (a, b) in results.items()}))
    return results


def export(net):
    OUT.mkdir(parents=True, exist_ok=True)
    model = Exported(net).eval()
    dummy = torch.zeros(1, SEQ_LEN, FRAME_DIM)
    torch.onnx.export(
        model, (dummy,), OUT / 'sign.onnx',
        input_names=['frames'], output_names=['probs'],
        opset_version=17, dynamo=False,
    )
    lexicon = json.loads(LEXICON.read_text())['signs']
    labels = [{'id': i, 'word': lexicon[str(i)]['word']} for i in CLASS_IDS]
    (OUT / 'labels.json').write_text(json.dumps(labels, ensure_ascii=False, indent=1))
    print(f'exported {OUT / "sign.onnx"} with {N_CLASSES} classes')


def final():
    seqs, labels = [], []
    for s in SIGNERS:
        a, b = load(s)
        seqs += a
        labels += b
    print(f'training on {len(seqs)} clips from all signers')
    net = fit(seqs, labels)
    export(net)


if __name__ == '__main__':
    {'eval': leave_one_signer_out, 'final': final}[sys.argv[1] if len(sys.argv) > 1 else 'eval']()
