"""Handshape features for static signs (letters, easy gestures).

Must match web/src/handshape.js exactly.

Input: 21 hand landmarks as (x, y, z), x/y/z scaled by the image width
(for a square photo the raw MediaPipe values; in the browser x*W, y*H, z*W),
and whether MediaPipe called it a right hand.
Output: 63 numbers: every point relative to the wrist, in units of the
wrist-to-middle-knuckle length, with left hands mirrored onto right ones.
Orientation is kept on purpose: some letters differ only by where the hand
points (و, ع, غ).
"""

import numpy as np

HAND_DIM = 63
WRIST, MIDDLE_MCP = 0, 9


def hand_features(points, right):
    p = np.asarray(points, np.float32).reshape(21, 3).copy()
    if not right:
        p[:, 0] = -p[:, 0]
    p -= p[WRIST]
    scale = np.linalg.norm(p[MIDDLE_MCP, :2]) or 1.0
    return (p / scale).reshape(HAND_DIM)
