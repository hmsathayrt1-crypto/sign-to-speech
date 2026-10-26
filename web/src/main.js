import './style.css';
import { createHandTracker, createTracker } from './tracker.js';
import { clearCanvas, drawResult } from './draw.js';
import { frameVector, hasLeftHand, hasRightHand } from './features.js';
import { CONFIDENT, UNSURE, createRecognizer } from './recognizer.js';
import { speak, stopSpeaking } from './speech.js';
import { buildSentence } from './sentence.js';
import { registerServiceWorker, setupInstall } from './pwa.js';
import { setupGuide } from './guide.js';
import { createHandReader, loadCustom, loadLetters, saveCustom } from './handreader.js';
import { phraseFor, setupHandGuide } from './handguide.js';
import { getMode, modeButtons, onMode } from './mode.js';
import lexicon from './lexicon.json' with { type: 'json' };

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
const holdBar = document.getElementById('hold');
const idleHint = document.getElementById('idle-hint');

const digits = new Intl.NumberFormat('ar', { maximumFractionDigits: 0 });

let tracker = null; // Holistic, for KArSL words
let recognizer = null;
let handTracker = null; // hands only, for easy gestures and letters
let handReader = null;
let letterNet = null;
let readerMode = null; // the mode handReader was made for
let teaching = null; // { phrase, until, samples } while learning a sign
let stream = null;
let running = false;
let lastTimestamp = -1;

// MediaPipe sees the camera mirrored, as in the KArSL training videos
// (recorded mirrored by Kinect). Same orientation as training, so the
// signer's right hand and movement directions match what the model learned.
const mirror = document.createElement('canvas');
const mirrorCtx = mirror.getContext('2d');

function mirroredFrame() {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (mirror.width !== w || mirror.height !== h) {
    mirror.width = w;
    mirror.height = h;
  }
  mirrorCtx.setTransform(-1, 0, 0, 1, w, 0);
  mirrorCtx.drawImage(video, 0, 0, w, h);
  return mirror;
}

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
  noHand: ['ارفع يدك', 'قرّب يدك من الكاميرا والكف ظاهرة.'],
};

const HAND_READY = {
  easy: ['أشِر', 'اعمل شكلاً من القاموس وثبّته لحظة.'],
  letters: ['تهجّى', 'اعمل شكل الحرف وثبّته لحظة.'],
};

function setLiveStatus(key, now) {
  if (key !== pendingKey) {
    pendingKey = key;
    pendingSince = now;
    return;
  }
  if (now - pendingSince < STEADY_MS || now < holdUntil || speakingSentence || practice || teaching || !choicesEl.hidden) return;
  if (key === 'hand') {
    setBoard(...HAND_READY[getMode()]);
    return;
  }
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

// ---------- practice (from the dictionary) ----------

let practice = null; // { id, word } while practising one sign

function practiceButtons() {
  const again = document.createElement('button');
  again.type = 'button';
  again.className = 'choice';
  again.textContent = 'شاهد الحركة';
  again.addEventListener('click', () => (location.hash = `guide/${practice.id}`));
  const end = document.createElement('button');
  end.type = 'button';
  end.className = 'choice choice-none';
  end.textContent = 'إنهاء التمرين';
  end.addEventListener('click', endPractice);
  choicesEl.replaceChildren(again, end);
  choicesEl.hidden = false;
}

async function startPractice(sign) {
  practice = sign;
  // Starting the camera shows its own loading lines; prompt once it runs.
  if (!running) await start();
  if (!running || practice !== sign) return;
  setBoard(sign.word, `تمرين: أشِر «${sign.word}» ثم أنزل يديك.`);
  practiceButtons();
}

function endPractice() {
  practice = null;
  hideChoices();
  setBoard('جاهز', running ? 'أشِر، ثم أنزل يديك.' : 'اضغط «ابدأ» لتشغيل الكاميرا.');
}

function onPracticeResult(ranked) {
  const [top] = ranked;
  const target = practice.word;
  if (top.id === practice.id && top.prob >= UNSURE) {
    setBoard('أحسنت', `فهمتُ «${target}». أعدها أو ارجع للقاموس.`);
    say(target);
  } else if (ranked.some((r) => r.id === practice.id)) {
    setBoard('قريب', `ظننتها «${top.word}». أعد «${target}» بوضوح وبسرعتك العادية.`);
  } else {
    setBoard('حاول مرة أخرى', `فهمتها «${top.word}». شاهد الحركة ثم أعد «${target}».`);
  }
  practiceButtons();
}

function onRecognized(ranked) {
  // Signs made while the dictionary covers the screen are not meant to speak.
  if (speakingSentence || document.body.classList.contains('guide-open')) return;
  if (practice) return onPracticeResult(ranked);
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
    if (getMode() === 'words') wordsFrame(now);
    else handFrame(now);
    updateFps(now);
  }
  video.requestVideoFrameCallback
    ? video.requestVideoFrameCallback(onFrame)
    : requestAnimationFrame(onFrame);
}

function wordsFrame(now) {
  const result = tracker.detectForVideo(mirroredFrame(), now);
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
}

// Letter forms to lexicon ids, so spelled letters join into names.
const LETTER_ID = {};
for (const [id, e] of Object.entries(lexicon.signs)) if (e.cat === 'letter') LETTER_ID[e.form] ??= id;

function handFrame(now) {
  const result = handTracker.detectForVideo(mirroredFrame(), now);
  // MediaPipe names hands assuming a mirrored selfie frame, which this is.
  const hands = { left: [], right: [] };
  result.landmarks.forEach((h, i) => {
    const side = result.handednesses[i]?.[0]?.categoryName === 'Right' ? 'right' : 'left';
    hands[side].push(h);
  });
  drawResult(overlay, video, { poseLandmarks: [], faceLandmarks: [], leftHandLandmarks: hands.left, rightHandLandmarks: hands.right });
  setMeter(meterRight, hands.right.length > 0);
  setMeter(meterLeft, hands.left.length > 0);
  const aspect = video.videoWidth / video.videoHeight;

  if (teaching) return teachFrame(result, aspect, now);

  const r = handReader.push(result, aspect, now);
  holdBar.style.setProperty('--p', r.progress);
  app.toggleAttribute('data-holding', r.progress > 0);
  if (r.candidate && now >= holdUntil && !speakingSentence) {
    boardSub.textContent = `ثبّت يدك… ${labelText(r.candidate)}`;
  }
  if (r.emit && !speakingSentence && !document.body.classList.contains('guide-open')) {
    const e = r.emit;
    if (getMode() === 'letters') accept({ id: LETTER_ID[e.key] ?? { cat: 'letter', form: e.key }, word: e.key });
    else accept({ id: { cat: 'phrase', form: labelText(e) }, word: labelText(e) });
  }
  setLiveStatus(r.hand ? 'hand' : 'noHand', now);
}

function labelText(label) {
  if (label.custom) return label.custom.phrase;
  if (getMode() === 'letters') return label.key;
  return phraseFor(label.key);
}

// ---------- teaching a sign of one's own ----------

const TEACH_COUNTDOWN = 3000;
const TEACH_RECORD = 2500;

async function teach(phrase) {
  location.hash = '';
  if (getMode() !== 'easy') document.querySelector('#modes [data-mode="easy"]').click();
  if (!running) await start();
  if (!running) return;
  teaching = { phrase, start: performance.now(), samples: [] };
}

function teachFrame(result, aspect, now) {
  const t = now - teaching.start;
  if (t < TEACH_COUNTDOWN) {
    setBoard(String(Math.ceil((TEACH_COUNTDOWN - t) / 1000)), `جهّز شكل «${teaching.phrase}» بيدك…`);
    return;
  }
  if (t < TEACH_COUNTDOWN + TEACH_RECORD) {
    const f = handReader.features(result, aspect);
    if (f) teaching.samples.push(Array.from(f, (v) => Math.round(v * 1000) / 1000));
    setBoard('ثبّت يدك', 'أتعلّم الشكل… حرّكها قليلاً يميناً ويساراً.');
    holdBar.style.setProperty('--p', (t - TEACH_COUNTDOWN) / TEACH_RECORD);
    app.toggleAttribute('data-holding', true);
    return;
  }
  const { phrase, samples } = teaching;
  teaching = null;
  app.toggleAttribute('data-holding', false);
  if (samples.length < 6) {
    setBoard('لم أرَ يدك', 'حاول مرة أخرى ويدك قريبة وواضحة.', 'error');
    holdBoard(4000);
    return;
  }
  // Keep ~25 samples spread across the recording.
  const step = Math.max(1, Math.floor(samples.length / 25));
  const list = loadCustom();
  list.push({ id: Date.now().toString(36), phrase, samples: samples.filter((_, i) => i % step === 0) });
  if (!saveCustom(list)) {
    setBoard('لم تُحفظ', 'المتصفح لا يسمح بالحفظ على هذا الجهاز.', 'error');
    holdBoard(4000);
    return;
  }
  handGuide.renderOwn();
  handReader.reset();
  setBoard(phrase, 'تعلّمتُها. اعمل الشكل وثبّته لأقولها.');
  holdBoard(4000);
  say(phrase);
}

// ---------- start / stop ----------

function setBusy(busy, label) {
  toggle.disabled = busy;
  toggleLabel.textContent = label;
}

const progress = (p) => {
  boardSub.textContent = `يُحمَّل النموذج… ${digits.format(p * 100)}٪`;
};

async function loadModels() {
  const mode = getMode();
  if (mode === 'words') {
    if (!tracker) {
      setBoard('جارٍ التحميل', 'يُحمَّل النموذج مرة واحدة فقط.');
      tracker = await createTracker(progress);
    }
    if (!recognizer) {
      // Tracking still works without the sign model; recognition is skipped.
      recognizer = await createRecognizer().catch((err) => {
        console.error('sign model unavailable', err);
        return null;
      });
    }
    return;
  }
  if (!handTracker) {
    setBoard('جارٍ التحميل', 'يُحمَّل النموذج مرة واحدة فقط.');
    handTracker = await createHandTracker(progress);
  }
  if (mode === 'letters') letterNet ??= await loadLetters();
  if (readerMode !== mode) {
    handReader = createHandReader(mode, { net: letterNet, custom: loadCustom });
    readerMode = mode;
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
  if (getMode() === 'words') {
    setBoard('أبحث عنك', recognizer ? 'اجلس أمام الكاميرا.' : 'التعرّف على الإشارات غير متاح الآن؛ التتبع فقط.');
  } else {
    setBoard('ارفع يدك', 'قرّب يدك من الكاميرا والكف ظاهرة.');
  }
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
  practice = null;
  teaching = null;
  handReader?.reset();
  app.toggleAttribute('data-holding', false);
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

// ---------- modes ----------

const IDLE_HINT = {
  easy: 'ارفع يدك أمام الكاميرا واعمل شكلاً من القاموس.',
  letters: 'ارفع يدك أمام الكاميرا واعمل شكل الحرف.',
  words: 'ضع الهاتف أمامك بحيث تظهر يداك وصدرك.',
};

modeButtons(document.getElementById('modes'));
onMode((mode) => {
  app.dataset.mode = mode;
  idleHint.textContent = IDLE_HINT[mode];
  // Each mode needs its own model; restart the camera with it.
  if (running) {
    stop();
    start();
  }
});

app.dataset.state = 'idle';
renderTray();
registerServiceWorker();
const handGuide = setupHandGuide({ speak: (text) => say(text), teach });
setupGuide({ speak: (text, units) => say(text, units), practise: startPractice, letters: handGuide.renderLetters });
setupInstall(document.getElementById('install'), (line, sub) => {
  setBoard(line, sub);
  holdBoard(6000);
});
