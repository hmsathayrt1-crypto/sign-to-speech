import './style.css';
import { createTracker } from './tracker.js';
import { clearCanvas, drawResult } from './draw.js';

const app = document.querySelector('.app');
const video = document.getElementById('video');
const overlay = document.getElementById('overlay');
const toggle = document.getElementById('toggle');
const toggleLabel = document.getElementById('toggle-label');
const boardLine = document.getElementById('board-line');
const boardSub = document.getElementById('board-sub');
const fpsEl = document.getElementById('fps');
const meterRight = document.getElementById('meter-right');
const meterLeft = document.getElementById('meter-left');

const digits = new Intl.NumberFormat('ar', { maximumFractionDigits: 0 });

let tracker = null;
let stream = null;
let running = false;
let lastTimestamp = -1;

// ---------- call board ----------

let shownLine = boardLine.textContent.trim();

/** Shows a line on the board; a change flips in like a flap. */
function setBoard(line, sub = '', tone = 'normal') {
  app.dataset.tone = tone;
  boardSub.textContent = sub;
  if (line === shownLine) return;
  shownLine = line;
  const flap = document.createElement('span');
  flap.className = 'flap';
  flap.dataset.in = '';
  flap.textContent = line;
  boardLine.replaceChildren(flap);
}

// Live status only changes the board after it holds steady, so a hand
// flickering at the frame edge does not make the board flap constantly.
const STEADY_MS = 350;
let pendingKey = '';
let pendingSince = 0;

function setLiveStatus(key, now) {
  if (key !== pendingKey) {
    pendingKey = key;
    pendingSince = now;
    return;
  }
  if (now - pendingSince < STEADY_MS) return;
  const [line, sub] = LIVE_STATUS[key];
  setBoard(line, sub);
}

const LIVE_STATUS = {
  nobody: ['لا أرى أحداً', 'اجلس أمام الكاميرا بحيث يظهر صدرك ويداك.'],
  noHands: ['ارفع يديك', 'يداك خارج الصورة.'],
  oneHand: ['يد واحدة', 'أرى يداً واحدة.'],
  twoHands: ['أرى يديك', 'كل شيء جاهز للإشارة.'],
};

// ---------- errors ----------

function cameraError(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return ['الكاميرا مرفوضة', 'اسمح بالكاميرا من إعدادات المتصفح، ثم اضغط «ابدأ» مرة أخرى.'];
    case 'NotFoundError':
    case 'OverconstrainedError':
      return ['لا توجد كاميرا', 'هذا الجهاز لا يحتوي كاميرا يمكن استخدامها.'];
    case 'NotReadableError':
      return ['الكاميرا مشغولة', 'أغلق أي تطبيق آخر يستخدم الكاميرا، ثم حاول مرة أخرى.'];
    default:
      return ['تعذّر تشغيل الكاميرا', 'أعد تحميل الصفحة وحاول مرة أخرى.'];
  }
}

// ---------- frame loop ----------

let frames = 0;
let fpsWindowStart = 0;

function updateFps(now) {
  frames += 1;
  if (now - fpsWindowStart >= 1000) {
    fpsEl.textContent = `${digits.format((frames * 1000) / (now - fpsWindowStart))} إطار/ث`;
    fpsEl.hidden = false;
    frames = 0;
    fpsWindowStart = now;
  }
}

function setMeter(meter, on) {
  meter.toggleAttribute('data-on', on);
}

function onFrame() {
  if (!running) return;
  const now = performance.now();
  // detectForVideo needs strictly increasing timestamps.
  if (video.readyState >= 2 && now > lastTimestamp) {
    lastTimestamp = now;
    const result = tracker.detectForVideo(video, now);
    drawResult(overlay, video, result);

    // Holistic labels hands as if the frame were already mirrored, so its
    // "left" hand is the signer's right (checked against a test photo). The
    // video is shown mirrored, so the signer's right hand is on screen right.
    const right = result.leftHandLandmarks.length > 0;
    const left = result.rightHandLandmarks.length > 0;
    setMeter(meterRight, right);
    setMeter(meterLeft, left);

    const hands = Number(right) + Number(left);
    const key = result.poseLandmarks.length === 0 && hands === 0
      ? 'nobody'
      : ['noHands', 'oneHand', 'twoHands'][hands];
    setLiveStatus(key, now);
    updateFps(now);
  }
  video.requestVideoFrameCallback
    ? video.requestVideoFrameCallback(onFrame)
    : requestAnimationFrame(onFrame);
}

// ---------- start / stop ----------

function setBusy(busy, label) {
  toggle.disabled = busy;
  toggleLabel.textContent = label;
}

async function start() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setBoard('الاتصال غير آمن', 'افتح الصفحة عبر رابط يبدأ بـ https.', 'error');
    return;
  }

  setBusy(true, 'جارٍ التشغيل…');
  try {
    if (!tracker) {
      setBoard('جارٍ التحميل', 'يُحمَّل النموذج مرة واحدة فقط.');
      tracker = await createTracker((p) => {
        boardSub.textContent = `يُحمَّل النموذج… ${digits.format(p * 100)}٪`;
      });
    }
  } catch (err) {
    console.error(err);
    setBoard('تعذّر تحميل النموذج', 'تحقق من الإنترنت، ثم اضغط «ابدأ» مرة أخرى.', 'error');
    setBusy(false, 'ابدأ');
    return;
  }

  try {
    setBoard('اسمح بالكاميرا', 'وافق على طلب المتصفح لاستخدام الكاميرا.');
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
  } catch (err) {
    console.error(err);
    stopStream();
    setBoard(...cameraError(err), 'error');
    setBusy(false, 'ابدأ');
    return;
  }

  running = true;
  app.dataset.state = 'running';
  setBoard('أبحث عنك', 'اجلس أمام الكاميرا.');
  setBusy(false, 'إيقاف');
  fpsWindowStart = performance.now();
  frames = 0;
  onFrame();
}

function stopStream() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  video.srcObject = null;
}

function stop() {
  running = false;
  stopStream();
  clearCanvas(overlay);
  setMeter(meterRight, false);
  setMeter(meterLeft, false);
  pendingKey = '';
  fpsEl.hidden = true;
  app.dataset.state = 'idle';
  setBoard('متوقف', 'اضغط «ابدأ» للمتابعة.');
  toggleLabel.textContent = 'ابدأ';
}

toggle.addEventListener('click', () => (running ? stop() : start()));

// Release the camera when the page is hidden, so it is never left on.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running) stop();
});

app.dataset.state = 'idle';
