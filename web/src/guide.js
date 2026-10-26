// The dictionary: every sign the model knows, with a looping skeleton of how
// it is made, search, categories, and a detail view to hear it or practise
// it with the camera. Opened with #guide, a sign with #guide/<id>, so the
// phone's back button closes it.
import lexicon from './lexicon.json' with { type: 'json' };
import { buildSentence } from './sentence.js';
import { bounds, drawFrame, frames } from './skeleton.js';
import { modeButtons, onMode } from './mode.js';

// Everyday first, health last.
const CATEGORIES = [
  ['all', 'الكل'],
  ['greet', 'تحيات'],
  ['feel', 'مشاعر وحال'],
  ['verb', 'أفعال'],
  ['people', 'العائلة والناس'],
  ['thing', 'البيت والأشياء'],
  ['direction', 'اتجاهات'],
  ['place', 'أماكن'],
  ['number', 'أرقام'],
  ['letter', 'الحروف'],
  ['symptom', 'أعراض وأمراض'],
  ['body', 'الجسم'],
  ['need', 'علاج وفحوص'],
  ['topic', 'مواضيع صحية'],
];
const CAT_NAME = Object.fromEntries(CATEGORIES);
const HOLD_FRAMES = 8; // pause on the last frame before looping

const $ = (id) => document.getElementById(id);

/**
 * @param {{ speak: (text: string, units?: string[]) => Promise<void>,
 *           practise: (sign: {id: number, word: string}) => void,
 *           letters: () => void }} actions
 */
export function setupGuide(actions) {
  const root = $('guide');
  const list = $('guide-list');
  const grid = $('sign-grid');
  const detail = $('sign-detail');
  const search = $('guide-search');
  const cats = $('guide-cats');
  let data = null;
  let labels = null;
  let category = 'all';
  let current = null; // sign shown in the detail view
  let slow = false;


  // ---------- loading ----------

  async function load() {
    if (data) return;
    [data, labels] = await Promise.all([
      fetch('/guide/signs.json').then((r) => r.json()),
      fetch('/model/labels.json').then((r) => r.json()),
    ]);
    renderGrid();
    renderCategories();
  }

  // ---------- list ----------

  function renderCategories() {
    const present = new Set(tiles.map((t) => t.cat));
    cats.replaceChildren(
      ...CATEGORIES.filter(([key]) => key === 'all' || present.has(key)).map(([key, name]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cat';
        b.textContent = name;
        b.setAttribute('aria-pressed', String(key === category));
        b.addEventListener('click', () => {
          category = key;
          for (const other of cats.children) other.setAttribute('aria-pressed', String(other === b));
          filter();
        });
        return b;
      }),
    );
  }

  const tiles = [];

  function renderGrid() {
    // Signs the model knows and the app offers, ordered by category.
    const known = new Map(labels.map((l) => [String(l.id), l]));
    const order = CATEGORIES.map(([key]) => key);
    const ids = Object.keys(lexicon.signs)
      .filter((id) => known.has(id) && data.signs[id])
      .sort((a, b) => order.indexOf(lexicon.signs[a].cat) - order.indexOf(lexicon.signs[b].cat));
    for (const id of ids) {
      const label = { ...known.get(id), word: lexicon.signs[id].word };
      const sign = data.signs[id];
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'sign-tile';
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      const word = document.createElement('span');
      word.className = 'sign-word';
      word.textContent = label.word;
      button.append(canvas, word);
      button.addEventListener('click', () => (location.hash = `guide/${label.id}`));
      li.append(button);
      grid.append(li);
      const fs = frames(sign);
      tiles.push({ li, canvas, label, cat: lexicon.signs[label.id]?.cat, frames: fs, box: bounds(fs), visible: false });
    }
    if (!root.querySelector('[data-panel="words"]').hidden) $('guide-count').textContent = `${tiles.length} إشارة`;
    $('vocab-note').textContent = tiles.some((t) => t.cat === 'greet')
      ? `أفهم هذه الإشارات فقط (${tiles.length})، من لغة الإشارة السعودية.`
      : `أفهم هذه الإشارات فقط (${tiles.length})، من لغة الإشارة السعودية. الكلمات اليومية (التحيات والعائلة والمشاعر والحروف) قيد التدريب وستظهر هنا قريباً.`;
    observe();
  }

  function normalize(s) {
    return s.replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ً-ْ]/g, '').trim();
  }

  function filter() {
    const q = normalize(search.value);
    let shown = 0;
    for (const t of tiles) {
      const match = (category === 'all' || t.cat === category) &&
        (!q || normalize(t.label.word).includes(q) || normalize(t.label.ar ?? '').includes(q));
      t.li.hidden = !match;
      shown += match;
    }
    $('guide-empty').hidden = shown > 0;
  }

  search.addEventListener('input', filter);

  // Only tiles on screen animate.
  let observer = null;
  function observe() {
    observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const t = tiles.find((x) => x.li === e.target);
        if (t) t.visible = e.isIntersecting;
      }
    }, { root: null, rootMargin: '100px' });
    for (const t of tiles) observer.observe(t.li);
  }

  // ---------- panels: one per mode ----------

  const COUNT = { easy: 'إشارات سهلة', letters: 'حروف', words: '' };
  modeButtons($('guide-modes'));
  onMode((mode) => {
    for (const p of root.querySelectorAll('.guide-panel')) p.hidden = p.dataset.panel !== mode;
    if (mode === 'letters') actions.letters();
    $('guide-count').textContent = mode === 'words' ? (tiles.length ? `${tiles.length} إشارة` : '') : COUNT[mode];
  });

  // ---------- detail ----------

  const detailCanvas = $('detail-canvas');

  function showDetail(id) {
    const t = tiles.find((x) => String(x.label.id) === String(id));
    if (!t) return showList();
    current = t;
    list.hidden = true;
    detail.hidden = false;
    $('detail-word').textContent = t.label.word;
    $('detail-cat').textContent = CAT_NAME[t.cat] ?? '';
    $('detail-example').textContent = `مثال: «${buildSentence([t.label.id]).text}»`;
    root.scrollTop = 0;
  }

  function showList() {
    current = null;
    detail.hidden = true;
    list.hidden = false;
  }

  $('detail-hear').addEventListener('click', () => current && actions.speak(current.label.word));
  $('detail-slow').addEventListener('click', (e) => {
    slow = !slow;
    e.currentTarget.setAttribute('aria-pressed', String(slow));
  });
  $('detail-try').addEventListener('click', () => {
    if (!current) return;
    const sign = { id: current.label.id, word: current.label.word };
    location.hash = '';
    actions.practise(sign);
  });

  // ---------- animation ----------

  let tick = 0;
  let last = 0;
  function fit(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }
  function frameAt(fs, step) {
    const i = step % (fs.length + HOLD_FRAMES);
    return fs[Math.min(i, fs.length - 1)];
  }
  function loop(now) {
    if (root.hidden) return;
    requestAnimationFrame(loop);
    if (now - last < 1000 / data.fps) return;
    last = now;
    tick += 1;
    if (current) {
      fit(detailCanvas);
      drawFrame(detailCanvas.getContext('2d'), frameAt(current.frames, slow ? tick >> 1 : tick), current.box);
    } else {
      for (const t of tiles) {
        if (!t.visible || t.li.hidden) continue;
        fit(t.canvas);
        drawFrame(t.canvas.getContext('2d'), frameAt(t.frames, tick), t.box);
      }
    }
  }

  // ---------- routing ----------

  async function route() {
    const m = location.hash.match(/^#guide(?:\/(\d+))?$/);
    if (!m) {
      root.hidden = true;
      document.body.classList.remove('guide-open');
      return;
    }
    const opening = root.hidden;
    root.hidden = false;
    document.body.classList.add('guide-open');
    await load();
    m[1] ? showDetail(m[1]) : showList();
    if (opening) requestAnimationFrame(loop);
  }

  window.addEventListener('hashchange', route);
  $('guide-back').addEventListener('click', () => history.back());
  for (const b of document.querySelectorAll('#open-guide, [data-open-guide]')) {
    b.addEventListener('click', () => (location.hash = 'guide'));
  }
  // A deep link (or reload) straight into the guide still has somewhere to
  // go back to.
  if (location.hash.startsWith('#guide')) {
    const target = location.hash;
    history.replaceState(null, '', location.pathname);
    history.pushState(null, '', target);
  }
  route();
}
