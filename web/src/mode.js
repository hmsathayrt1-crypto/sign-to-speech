// Which kind of signs the app reads: easy gestures, letters, or KArSL words.
// Remembered on this device; the header and the dictionary share it.

const KEY = 'isharah.mode';
const MODES = ['easy', 'letters', 'words'];
const listeners = new Set();

let mode = 'easy';
try {
  const saved = localStorage.getItem(KEY);
  if (MODES.includes(saved)) mode = saved;
} catch {
  // Storage blocked: start on easy gestures every time.
}

export const getMode = () => mode;

export function setMode(next) {
  if (!MODES.includes(next) || next === mode) return;
  mode = next;
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // Not remembered; still switches.
  }
  for (const fn of listeners) fn(mode);
}

/** Calls fn now and on every change. */
export function onMode(fn) {
  listeners.add(fn);
  fn(mode);
}

/** Wires a row of [data-mode] buttons to the shared mode. */
export function modeButtons(container) {
  container.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (b) setMode(b.dataset.mode);
  });
  onMode((m) => {
    for (const b of container.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
  });
}
