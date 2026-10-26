// Dictionary panels for the one-hand modes: easy gestures (each phrase can be
// changed), the user's own taught signs, and the letter handshapes drawn from
// a typical ArASL2018 photo of each letter.

import { GESTURES } from './gestures.js';
import { loadCustom, saveCustom } from './handreader.js';

const PHRASES = 'isharah.phrases';

function overrides() {
  try {
    return JSON.parse(localStorage.getItem(PHRASES) || '{}');
  } catch {
    return {};
  }
}

/** What a gesture says now: the user's phrase, or the default. */
export function phraseFor(key) {
  return overrides()[key] || GESTURES.find((g) => g.key === key)?.phrase || key;
}

function setPhrase(key, text) {
  const all = overrides();
  const g = GESTURES.find((x) => x.key === key);
  if (!text || text === g.phrase) delete all[key];
  else all[key] = text;
  try {
    localStorage.setItem(PHRASES, JSON.stringify(all));
  } catch {
    // Not saved; the default stays.
  }
}

const $ = (id) => document.getElementById(id);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function smallButton(label, onClick) {
  const b = el('button', 'cat', label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/**
 * @param {{ speak: (text: string) => void, teach: (phrase: string) => void }} actions
 */
export function setupHandGuide(actions) {
  // ---------- easy gestures ----------

  function renderGestures() {
    $('gesture-list').replaceChildren(
      ...GESTURES.map((g) => {
        const li = el('li', 'gesture');
        const emoji = el('span', 'gesture-emoji', g.emoji);
        emoji.setAttribute('aria-hidden', 'true');
        const body = el('div', 'gesture-body');
        const phrase = el('p', 'gesture-phrase', phraseFor(g.key));
        const how = el('p', 'gesture-how', g.how);
        const tools = el('div', 'gesture-tools');
        tools.append(
          smallButton('اسمعها', () => actions.speak(phraseFor(g.key))),
          smallButton('غيّر المعنى', () => edit(li, g)),
        );
        body.append(phrase, how, tools);
        li.append(emoji, body);
        return li;
      }),
    );
  }

  function edit(li, g) {
    const form = el('form', 'gesture-edit');
    const input = el('input');
    input.type = 'text';
    input.maxLength = 40;
    input.value = phraseFor(g.key);
    input.setAttribute('aria-label', `معنى ${g.emoji}`);
    const save = el('button', 'cat', 'احفظ');
    save.type = 'submit';
    save.setAttribute('aria-pressed', 'true');
    const reset = smallButton('الأصلي', () => {
      setPhrase(g.key, '');
      renderGestures();
    });
    form.append(input, save, reset);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      setPhrase(g.key, input.value.trim());
      renderGestures();
    });
    li.querySelector('.gesture-tools').replaceWith(form);
    input.focus();
    input.select();
  }

  // ---------- own signs ----------

  function renderOwn() {
    const list = loadCustom();
    $('own-list').replaceChildren(
      ...list.map((sign) => {
        const li = el('li', 'own-item');
        li.append(
          el('span', 'own-name', sign.phrase),
          smallButton('اسمعها', () => actions.speak(sign.phrase)),
          smallButton('احذف', () => {
            saveCustom(loadCustom().filter((s) => s.id !== sign.id));
            renderOwn();
          }),
        );
        return li;
      }),
    );
  }

  $('own-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const phrase = $('own-phrase').value.trim();
    if (!phrase) return;
    $('own-phrase').value = '';
    actions.teach(phrase);
  });

  // ---------- letters ----------

  let lettersDrawn = false;

  async function renderLetters() {
    if (lettersDrawn) return;
    lettersDrawn = true;
    const hands = await fetch('/guide/letters.json').then((r) => r.json()).catch(() => ({}));
    $('letter-grid').replaceChildren(
      ...Object.entries(hands).sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b)).map(([letter, points]) => {
        const li = el('li');
        const b = el('button', 'sign-tile');
        b.type = 'button';
        const canvas = el('canvas');
        canvas.setAttribute('aria-hidden', 'true');
        b.append(canvas, el('span', 'sign-word letter-word', letter));
        b.setAttribute('aria-label', `الحرف ${letter}`);
        b.addEventListener('click', () => actions.speak(letter));
        li.append(b);
        requestAnimationFrame(() => drawHand(canvas, points));
        return li;
      }),
    );
  }

  renderGestures();
  renderOwn();
  return { renderOwn, renderLetters };
}

const ORDER = ['ا', 'ب', 'ت', 'ث', 'ج', 'ح', 'خ', 'د', 'ذ', 'ر', 'ز', 'س', 'ش', 'ص', 'ض', 'ط', 'ظ', 'ع', 'غ', 'ف', 'ق', 'ك', 'ل', 'م', 'ن', 'ه', 'و', 'ي', 'ى', 'ة', 'ال', 'لا'];

const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
const PALM = [0, 1, 5, 9, 13, 17];

/** Draws one canonical hand (wrist at 0,0, y down) filling the canvas. */
function drawHand(canvas, points) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(canvas.clientWidth * dpr);
  canvas.height = Math.round(canvas.clientHeight * dpr);
  const ctx = canvas.getContext('2d');
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = 0.16;
  const scale = Math.min(canvas.width / (x1 - x0), canvas.height / (y1 - y0)) * (1 - 2 * pad);
  const ox = (canvas.width - (x1 - x0) * scale) / 2 - x0 * scale;
  const oy = (canvas.height - (y1 - y0) * scale) / 2 - y0 * scale;
  const at = (i) => [ox + points[i][0] * scale, oy + points[i][1] * scale];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Palm as a soft shape, so the hand reads as a hand, not a graph.
  ctx.fillStyle = 'rgba(255, 176, 32, 0.14)';
  ctx.beginPath();
  PALM.forEach((i, k) => (k ? ctx.lineTo(...at(i)) : ctx.moveTo(...at(i))));
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#ffb020';
  ctx.lineWidth = Math.max(3, scale * 0.09);
  ctx.beginPath();
  for (const [a, b] of BONES) {
    ctx.moveTo(...at(a));
    ctx.lineTo(...at(b));
  }
  ctx.stroke();
  ctx.fillStyle = '#f4efe6';
  for (const i of [4, 8, 12, 16, 20]) {
    ctx.beginPath();
    ctx.arc(...at(i), Math.max(3, scale * 0.07), 0, Math.PI * 2);
    ctx.fill();
  }
}
