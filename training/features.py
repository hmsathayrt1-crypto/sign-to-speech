"""Per-frame landmark layout shared by extraction, training and the browser.

Keep this file and web/src/features.js in sync: the model is only valid
when both produce the same vector for the same frame.
"""

import numpy as np

# Face points that carry meaning in sign language: outer lips, brows, eyes,
# nose tip and chin. Indices into MediaPipe's 478-point face mesh.
FACE_POINTS = [
    61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185,
    70, 63, 105, 66, 107, 336, 296, 334, 293, 300,
    33, 133, 159, 145, 362, 263, 386, 374,
    1, 152,
]

POSE_N = 33
HAND_N = 21
FACE_N = len(FACE_POINTS)

# Frame vector: pose (x, y, z, visibility), signer's right hand (x, y, z),
# signer's left hand (x, y, z), face subset (x, y, z). Missing parts are 0.
POSE_SLICE = slice(0, POSE_N * 4)
RHAND_SLICE = slice(POSE_SLICE.stop, POSE_SLICE.stop + HAND_N * 3)
LHAND_SLICE = slice(RHAND_SLICE.stop, RHAND_SLICE.stop + HAND_N * 3)
FACE_SLICE = slice(LHAND_SLICE.stop, LHAND_SLICE.stop + FACE_N * 3)
FRAME_DIM = FACE_SLICE.stop  # 378


def frame_vector(result):
    """Flattens a MediaPipe HolisticLandmarkerResult into FRAME_DIM floats.

    KArSL videos are mirrored (Kinect records like a mirror), so MediaPipe's
    "left" hand is the signer's right hand; the browser mirrors the camera
    frame to match. We store by the signer's own side.
    """
    v = np.zeros(FRAME_DIM, dtype=np.float32)
    if result.pose_landmarks:
        v[POSE_SLICE] = [c for p in result.pose_landmarks for c in (p.x, p.y, p.z, p.visibility or 0.0)]
    if result.left_hand_landmarks:
        v[RHAND_SLICE] = [c for p in result.left_hand_landmarks for c in (p.x, p.y, p.z)]
    if result.right_hand_landmarks:
        v[LHAND_SLICE] = [c for p in result.right_hand_landmarks for c in (p.x, p.y, p.z)]
    if result.face_landmarks:
        face = result.face_landmarks
        v[FACE_SLICE] = [c for i in FACE_POINTS for c in (face[i].x, face[i].y, face[i].z)]
    return v
