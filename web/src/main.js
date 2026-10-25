import './style.css';
import { createTracker } from './tracker.js';
import { clearCanvas, drawResult } from './draw.js';
import { frameVector, hasLeftHand, hasRightHand } from './features.js';
import { CONFIDENT, UNSURE, createRecognizer } from './recognizer.js';
import { speak, stopSpeaking } from './speech.js';
import { buildSentence } from './sentence.js';
import { registerServiceWorker, setupInstall } from './pwa.js';

const app = document.querySelector('.app');
const video = document.getElementById('video');
const overlay = document.getElementById('overlay');
const toggle = document.getElementById('toggle');
const toggleLabel = document.getElementById('toggle-label');
const boardLine = document.getElementById('board-line');
const boardSub = document.getElementById('board-sub');
const choicesEl = document.getElementById('choices');
const trayWords = document.getElementById('tray-words');
const speakBtn = document.getElementById('speak');
const undoBtn = document.getElementById('undo');
const fpsEl = document.getElementById('fps');
const meterRight = document.getElementById('meter-right');
const meterLeft = document.getElementById('meter-left');

const digits = new Intl.NumberFormat('ar', { maximumFractionDigits: 0 });

let tracker = null;
let recognizer = null;
let stream = null;
let running = false;
let lastTimestamp = -1;

// ---------- call board ----------

let shownLine = boardLine.textContent.trim();
// A recognized word or sentence stays on the board for a while before live
// tracking status may replace it.
let holdUntil = 0;
// While a sentence is spoken the board shows it and new signs are ignored,
// so the listener reads exactly what they hear.
let speakingSentence = false;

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
  boardLine.toggleAttribute('data-long', line.length > 16);
  boardLine.replaceChildren(flap);
}

function holdBoard(ms) {
  holdUntil = performance.now() + ms;
}

// Live status only changes the board after it holds steady, so a hand
// flickering at the frame edge does not make the board flap constantly.
const STEADY_MS = 350;
let pendingKey = '';
let pendingSince = 0;

const LIVE_STATUS = {
  nobody: ['لا أرى أحداً', 'اجلس أمام الكاميرا بحيث يظهر صدرك ويداك.'],
  noHands: ['ارفع يديك', 'يداك خارج الصورة.'],
  oneHand: ['يد واحدة', 'أرى يداً واحدة.'],
  twoHands: ['أرى يديك', 'كل شيء جاهز للإشارة.'],
  capturing: ['…', 'أتابع الإشارة.'],
};

function setLiveStatus(key, now) {
  if (key !== pendingKey) {
    pendingKey = key;
    pendingSince = now;
    return;
  }
  if (now - pendingSince < STEADY_MS || now < holdUntil || speakingSentence || !choicesEl.hidden) return;
  if (recognizer && key === 'twoHands') {
    setBoard('أشِر', 'أنزل يديك بعد كل إشارة لأفهمها.');
    return;
  }
  const [line, sub] = LIVE_STATUS[key];
  setBoard(line, sub);
}

// ---------- sentence tray ----------

const words = []; // { id, word } in signing order

function renderTray() {
  trayWords.replaceChildren(
    ...words.map((w) => {
      const li = document.createElement('li');
      li.textContent = w.word;
      return li;
    }),
  );
  speakBtn.disabled = words.length === 0;
  undoBtn.disabled = words.length === 0;
}

async function say(text, units) {
  app.toggleAttribute('data-speaking', true);
  try {
    await speak(text, units);
  } catch (err) {
    console.warn(err);
    boardSub.textContent = 'تعذّر تشغيل الصوت. اعرض الشاشة للطرف الآخر.';
  } finally {
    app.toggleAttribute('data-speaking', false);
  }
}

function accept(guess) {
  hideChoices();
  words.push({ id: guess.id, word: guess.word });
  renderTray();
  setBoard(guess.word, 'أُضيفت إلى الجملة.');
  holdBoard(2500);
  say(guess.word);
}

speakBtn.addEventListener('click', async () => {
  if (!words.length) return;
  speakBtn.disabled = true;
  undoBtn.disabled = true;
  const sentence = buildSentence(words.map((w) => w.id));
  speakingSentence = true;
  hideChoices();
  setBoard(sentence.text, '');
  await say(sentence.text, sentence.units);
  speakingSentence = false;
  holdBoard(4000);
  words.length = 0;
  renderTray();
});

undoBtn.addEventListener('click', () => {
  words.pop();
  renderTray();
});

// ---------- uncertain results ----------

function hideChoices() {
  choicesEl.hidden = true;
  choicesEl.replaceChildren();
}

function showChoices(ranked) {
  const buttons = ranked.map((guess) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'choice';
    b.textContent = guess.word;
    b.addEventListener('click', () => accept(guess));
    return b;
  });
  const none = document.createElement('button');
  none.type = 'button';
  none.className = 'choice choice-none';
  none.textContent = 'ولا واحدة';
  none.addEventListener('click', () => {
    hideChoices();
    setBoard('أعد الإشارة', 'أشِر ببطء ثم أنزل يديك.');
    holdBoard(2000);
  });
  choicesEl.replaceChildren(...buttons, none);
  choicesEl.hidden = false;
}

function onRecognized(ranked) {
  if (speakingSentence) return;
  const [top] = ranked;
  if (top.prob >= CONFIDENT) {
    accept(top);
  } else if (top.prob >= UNSURE) {
    setBoard(`${top.word}؟`, 'لست متأكداً. اختر الكلمة الصحيحة:');
    showChoices(ranked);
  } else {
    setBoard('لم أفهم', 'أعد الإشارة ببطء، ثم أنزل يديك.');
    holdBoard(2000);
  }
}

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

    const v = frameVector(result);
    const right = hasRightHand(v);
    const left = hasLeftHand(v);
    setMeter(meterRight, right);
    setMeter(meterLeft, left);

    if (recognizer) {
      recognizer.push(v, now).then((ranked) => ranked && running && onRecognized(ranked));
      app.toggleAttribute('data-capturing', recognizer.capturing);
    }

    const hands = Number(right) + Number(left);
    let key = result.poseLandmarks.length === 0 && hands === 0
      ? 'nobody'
      : ['noHands', 'oneHand', 'twoHands'][hands];
    if (recognizer?.capturing) key = 'capturing';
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

async function loadModels() {
  if (!tracker) {
    setBoard('جارٍ التحميل', 'يُحمَّل النموذج مرة واحدة فقط.');
    tracker = await createTracker((p) => {
      boardSub.textContent = `يُحمَّل النموذج… ${digits.format(p * 100)}٪`;
    });
  }
  if (!recognizer) {
    // Tracking still works without the sign model; recognition is skipped.
    recognizer = await createRecognizer().catch((err) => {
      console.error('sign model unavailable', err);
      return null;
    });
  }
}

async function start() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    setBoard('الاتصال غير آمن', 'افتح الصفحة عبر رابط يبدأ بـ https.', 'error');
    return;
  }

  setBusy(true, 'جارٍ التشغيل…');
  try {
    await loadModels();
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
  setBoard('أبحث عنك', recognizer ? 'اجلس أمام الكاميرا.' : 'التعرّف على الإشارات غير متاح الآن؛ التتبع فقط.');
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
  stopSpeaking();
  recognizer?.reset();
  hideChoices();
  clearCanvas(overlay);
  setMeter(meterRight, false);
  setMeter(meterLeft, false);
  app.toggleAttribute('data-capturing', false);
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
renderTray();
registerServiceWorker();
setupInstall(document.getElementById('install'), (line, sub) => {
  setBoard(line, sub);
  holdBoard(6000);
});
