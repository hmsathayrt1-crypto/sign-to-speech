// Speaks Arabic with no server: the device's own Arabic voice when it has
// one, otherwise the pre-generated Piper clips in /voice/ (one per word or
// phrase, played in sequence). Resolves when speaking ends.

let clipIndex = null;

function arabicVoice() {
  if (!('speechSynthesis' in window)) return null;
  return speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith('ar')) ?? null;
}

// Some browsers load voices asynchronously; ask early.
if ('speechSynthesis' in window) speechSynthesis.getVoices();

function speakWithDevice(text, voice) {
  return new Promise((resolve, reject) => {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 0.95;
    u.onend = () => resolve();
    u.onerror = (e) => reject(new Error(e.error || 'speech_error'));
    speechSynthesis.speak(u);
  });
}

let current = null;

async function speakWithClips(units) {
  clipIndex ??= await fetch('/voice/index.json').then((r) => r.json());
  const files = units.map((u) => clipIndex[u]);
  if (files.some((f) => !f)) throw new Error('missing_clip');
  for (const file of files) {
    const audio = new Audio(`/voice/${file}`);
    current = audio;
    await new Promise((resolve, reject) => {
      audio.onended = resolve;
      audio.onerror = () => reject(new Error('audio_error'));
      audio.play().catch(reject);
    });
    if (current !== audio) return; // stopped
  }
}

/**
 * @param {string} text  what to say
 * @param {string[]} units  the same text as clip units (see sentence.js)
 */
export async function speak(text, units = [text]) {
  const voice = arabicVoice();
  if (voice) {
    try {
      await speakWithDevice(text, voice);
      return;
    } catch (err) {
      console.warn('device voice failed, using clips', err);
    }
  }
  await speakWithClips(units);
}

export function stopSpeaking() {
  current?.pause();
  current = null;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
