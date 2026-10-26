// Dictionary panels for the one-hand modes: easy gestures (each phrase can be
// changed), the user's own taught signs, and a photo of each letter's
// handshape (cropped from the ArASL2018 reference chart, CC BY 4.0).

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
    const photos = await fetch('/guide/letters/index.json').then((r) => r.json()).catch(() => ({}));
    $('letter-grid').replaceChildren(
      ...ORDER.filter((l) => photos[l]).map((letter) => {
        const li = el('li');
        const b = el('button', 'sign-tile');
        b.type = 'button';
        const img = el('img');
        img.src = `/guide/letters/${photos[letter]}`;
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        b.append(img, el('span', 'sign-word letter-word', letter));
        b.setAttribute('aria-label', `الحرف ${letter}`);
        b.addEventListener('click', () => actions.speak(letter));
        li.append(b);
        return li;
      }),
    );
  }

  renderGestures();
  renderOwn();
  return { renderOwn, renderLetters };
}

const ORDER = ['ا', 'ب', 'ت', 'ث', 'ج', 'ح', 'خ', 'د', 'ذ', 'ر', 'ز', 'س', 'ش', 'ص', 'ض', 'ط', 'ظ', 'ع', 'غ', 'ف', 'ق', 'ك', 'ل', 'م', 'ن', 'ه', 'و', 'ي', 'ى', 'ة', 'ال', 'لا'];
