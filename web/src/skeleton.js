// Draws one frame of a sign from the dictionary data (make_guide.py): upper
// body in warm white, the signer's right hand in amber, the left in white.
// The KArSL videos are already mirrored, so drawing them as they are gives
// the mirror view the learner copies: the signer's right hand on the right.

const HAND = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
// Pose points 0-16: 0 nose, 7/8 ears, 11/12 shoulders, 13/14 elbows, 15/16 wrists.
// In the mirrored video MediaPipe's "left" side (11/13/15) is the signer's right.
const BODY_POINTS = [0, 7, 8, 11, 12, 13, 14];

const AMBER = '#ffb020';
const PAPER = 'rgba(244, 239, 230, 0.9)';
const BODY = 'rgba(244, 239, 230, 0.4)';

const pt = (flat, i) => [flat[i * 2], flat[i * 2 + 1]];

/**
 * Bounding box of everything a sign touches across all its frames, so each
 * animation is framed to its own movement (a hand above the head stays in).
 */
export function bounds(fs) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  };
  for (const f of fs) {
    for (const i of BODY_POINTS) add(...pt(f.pose, i));
    for (const hand of [f.right, f.left]) if (hand) for (let i = 0; i < 21; i++) add(...pt(hand, i));
  }
  return { x0, y0, x1, y1 };
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {{pose: number[], right: number[]|null, left: number[]|null}} f  one frame
 * @param {{x0: number, y0: number, x1: number, y1: number}} box  from bounds()
 */
export function drawFrame(ctx, f, box) {
  const { width: w, height: h } = ctx.canvas;
  ctx.clearRect(0, 0, w, h);
  const pad = 0.12;
  const s = Math.min((w * (1 - 2 * pad)) / (box.x1 - box.x0), (h * (1 - 2 * pad)) / (box.y1 - box.y0));
  const cx = (box.x0 + box.x1) / 2;
  const cy = (box.y0 + box.y1) / 2;
  const map = ([x, y]) => [w / 2 + (x - cx) * s, h / 2 + (y - cy) * s];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Head: a ring through the ears, centred on the nose.
  const nose = map(pt(f.pose, 0));
  const ears = [map(pt(f.pose, 7)), map(pt(f.pose, 8))];
  const r = Math.max(Math.hypot(ears[0][0] - ears[1][0], ears[0][1] - ears[1][1]) * 0.62, w * 0.05);
  ctx.strokeStyle = BODY;
  ctx.lineWidth = Math.max(1.5, w / 140);
  ctx.beginPath();
  ctx.arc(nose[0], nose[1], r, 0, Math.PI * 2);
  ctx.stroke();

  // Neck, shoulders, and each arm ending at its hand's wrist when tracked.
  const sl = map(pt(f.pose, 11));
  const sr = map(pt(f.pose, 12));
  const neck = [(sl[0] + sr[0]) / 2, (sl[1] + sr[1]) / 2];
  const lines = [[neck, [nose[0], nose[1] + r]], [sl, sr]];
  for (const [shoulder, elbow, wrist, hand] of [[11, 13, 15, f.right], [12, 14, 16, f.left]]) {
    const e = map(pt(f.pose, elbow));
    lines.push([map(pt(f.pose, shoulder)), e], [e, map(hand ? pt(hand, 0) : pt(f.pose, wrist))]);
  }
  ctx.beginPath();
  for (const [[ax, ay], [bx, by]] of lines) {
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
  }
  ctx.lineWidth = Math.max(2, w / 70);
  ctx.stroke();

  for (const [hand, color] of [[f.left, PAPER], [f.right, AMBER]]) {
    if (!hand) continue;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1.5, w / 110);
    ctx.beginPath();
    for (const [a, b] of HAND) {
      const [ax, ay] = map(pt(hand, a));
      const [bx, by] = map(pt(hand, b));
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();
    const dot = Math.max(1.5, w / 120);
    ctx.beginPath();
    for (const i of [4, 8, 12, 16, 20]) {
      const [x, y] = map(pt(hand, i));
      ctx.moveTo(x + dot, y);
      ctx.arc(x, y, dot, 0, Math.PI * 2);
    }
    ctx.fill();
  }
}

/** The frame list of a sign, with hands absent from the clip left null. */
export function frames(sign) {
  return sign.pose.map((pose, i) => ({
    pose,
    right: sign.right ? sign.right[i] : null,
    left: sign.left ? sign.left[i] : null,
  }));
}
