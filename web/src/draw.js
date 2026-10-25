import { HolisticLandmarker } from './tracker.js';

const AMBER = '#ffb020';
const BODY = 'rgba(244, 239, 230, 0.45)';
const FACE = 'rgba(244, 239, 230, 0.35)';

// Upper body only: signing happens above the waist, legs are noise.
const UPPER_BODY = HolisticLandmarker.POSE_CONNECTIONS.filter(
  ({ start, end }) => start <= 24 && end <= 24 && start > 10 && end > 10,
);

// Face parts that carry grammar in sign language: brows, eyes, mouth.
const FACE_PARTS = [
  HolisticLandmarker.FACE_LANDMARKS_LIPS,
  HolisticLandmarker.FACE_LANDMARKS_LEFT_EYEBROW,
  HolisticLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW,
  HolisticLandmarker.FACE_LANDMARKS_LEFT_EYE,
  HolisticLandmarker.FACE_LANDMARKS_RIGHT_EYE,
].flat();

/**
 * Maps normalized landmark coordinates onto a canvas showing the video with
 * `object-fit: cover`, so the overlay lines up with what the user sees.
 */
function coverMapper(canvas, video) {
  const w = canvas.width;
  const h = canvas.height;
  const scale = Math.max(w / video.videoWidth, h / video.videoHeight);
  const dw = video.videoWidth * scale;
  const dh = video.videoHeight * scale;
  const ox = (w - dw) / 2;
  const oy = (h - dh) / 2;
  return (p) => [ox + p.x * dw, oy + p.y * dh];
}

function strokeConnections(ctx, points, connections, map, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  for (const { start, end } of connections) {
    const a = points[start];
    const b = points[end];
    if (!a || !b) continue;
    const [ax, ay] = map(a);
    const [bx, by] = map(b);
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
  }
  ctx.stroke();
}

function dots(ctx, points, map, color, radius) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const p of points) {
    const [x, y] = map(p);
    ctx.moveTo(x + radius, y);
    ctx.arc(x, y, radius, 0, Math.PI * 2);
  }
  ctx.fill();
}

/** Keeps the canvas backing store matched to its CSS size and pixel ratio. */
export function fitCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return dpr;
}

export function drawResult(canvas, video, result) {
  const ctx = canvas.getContext('2d');
  const dpr = fitCanvas(canvas);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!video.videoWidth) return;

  const map = coverMapper(canvas, video);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const pose = result.poseLandmarks[0];
  if (pose) strokeConnections(ctx, pose, UPPER_BODY, map, BODY, 2 * dpr);

  const face = result.faceLandmarks[0];
  if (face) strokeConnections(ctx, face, FACE_PARTS, map, FACE, 1.25 * dpr);

  for (const hand of [result.leftHandLandmarks[0], result.rightHandLandmarks[0]]) {
    if (!hand) continue;
    ctx.shadowColor = 'rgba(255, 176, 32, 0.6)';
    ctx.shadowBlur = 8 * dpr;
    strokeConnections(ctx, hand, HolisticLandmarker.HAND_CONNECTIONS, map, AMBER, 3 * dpr);
    ctx.shadowBlur = 0;
    dots(ctx, hand, map, AMBER, 3.5 * dpr);
  }
}

export function clearCanvas(canvas) {
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
}
