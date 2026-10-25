// Speaks Arabic text: Workers AI voice when the server has one, otherwise
// the device's own Arabic voice. Resolves when speaking ends.

let serverVoice = true; // turned off after the server says it has none
let audio = null;

function arabicVoice() {
  const voices = speechSynthesis.getVoices();
  return voices.find((v) => v.lang?.toLowerCase().startsWith('ar')) ?? null;
}

// Some browsers load voices asynchronously.
if ('speechSynthesis' in window) {
  speechSynthesis.getVoices();
  speechSynthesis.addEventListener?.('voiceschanged', () => speechSynthesis.getVoices());
}

function speakWithDevice(text) {
  return new Promise((resolve, reject) => {
    if (!('speechSynthesis' in window)) {
      reject(new Error('no_speech'));
      return;
    }
    const voice = arabicVoice();
    if (!voice) {
      reject(new Error('no_arabic_voice'));
      return;
    }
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

async function speakWithServer(text) {
  const res = await fetch('/api/speak', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (res.status === 501 || res.status === 404 || res.status === 405) {
    serverVoice = false;
    throw new Error('no_server_voice');
  }
  if (!res.ok) throw new Error(`tts ${res.status}`);
  const url = URL.createObjectURL(await res.blob());
  audio?.pause();
  audio = new Audio(url);
  await new Promise((resolve, reject) => {
    audio.onended = resolve;
    audio.onerror = () => reject(new Error('audio_error'));
    audio.play().catch(reject);
  });
  URL.revokeObjectURL(url);
}

export async function speak(text) {
  if (serverVoice) {
    try {
      await speakWithServer(text);
      return;
    } catch (err) {
      if (serverVoice) console.warn('server voice failed, using device voice', err);
    }
  }
  await speakWithDevice(text);
}

export function stopSpeaking() {
  audio?.pause();
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}

/** Asks the server to turn sign words into one sentence. */
export async function toSentence(words) {
  try {
    const res = await fetch('/api/sentence', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ words }),
    });
    if (res.ok) return (await res.json()).sentence;
  } catch (err) {
    console.warn('sentence request failed', err);
  }
  return words.join(' ');
}
