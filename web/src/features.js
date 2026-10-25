// Per-frame landmark vector. Must match training/features.py exactly: the
// model is only valid when both produce the same numbers for a frame.

export const FACE_POINTS = [
  61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185,
  70, 63, 105, 66, 107, 336, 296, 334, 293, 300,
  33, 133, 159, 145, 362, 263, 386, 374,
  1, 152,
];

const POSE = 0; // 33 points × (x, y, z, visibility)
const RHAND = POSE + 33 * 4; // signer's right hand, 21 × (x, y, z)
const LHAND = RHAND + 21 * 3; // signer's left hand
const FACE = LHAND + 21 * 3; // FACE_POINTS × (x, y, z)
export const FRAME_DIM = FACE + FACE_POINTS.length * 3; // 378

function writeXYZ(v, offset, points) {
  for (let i = 0; i < points.length; i++) {
    v[offset + i * 3] = points[i].x;
    v[offset + i * 3 + 1] = points[i].y;
    v[offset + i * 3 + 2] = points[i].z;
  }
}

/**
 * Flattens a HolisticLandmarkerResult. Frames reach MediaPipe mirrored (as in
 * the KArSL videos), so its "left" hand is the signer's right.
 */
export function frameVector(result) {
  const v = new Float32Array(FRAME_DIM);
  const pose = result.poseLandmarks[0];
  if (pose) {
    for (let i = 0; i < pose.length; i++) {
      v[POSE + i * 4] = pose[i].x;
      v[POSE + i * 4 + 1] = pose[i].y;
      v[POSE + i * 4 + 2] = pose[i].z;
      v[POSE + i * 4 + 3] = pose[i].visibility ?? 0;
    }
  }
  const right = result.leftHandLandmarks[0];
  if (right) writeXYZ(v, RHAND, right);
  const left = result.rightHandLandmarks[0];
  if (left) writeXYZ(v, LHAND, left);
  const face = result.faceLandmarks[0];
  if (face) writeXYZ(v, FACE, FACE_POINTS.map((i) => face[i]));
  return v;
}

export const hasRightHand = (v) => v[RHAND] !== 0 || v[RHAND + 1] !== 0;
export const hasLeftHand = (v) => v[LHAND] !== 0 || v[LHAND + 1] !== 0;

/** Wrist heights (normalized y, 0 = top) of present hands. */
export function wristHeights(v) {
  const ys = [];
  if (hasRightHand(v)) ys.push(v[RHAND + 1]);
  if (hasLeftHand(v)) ys.push(v[LHAND + 1]);
  return ys;
}

/** Shoulder line y and shoulder width, or null without a pose. */
export function shoulders(v) {
  const lx = v[POSE + 11 * 4], ly = v[POSE + 11 * 4 + 1];
  const rx = v[POSE + 12 * 4], ry = v[POSE + 12 * 4 + 1];
  if (!lx && !rx) return null;
  return { y: (ly + ry) / 2, width: Math.hypot(lx - rx, ly - ry) };
}
