// POST /api/speak  { text }  →  audio/mpeg
//
// Arabic text-to-speech through Workers AI when TTS_MODEL is configured.
// Without it the endpoint answers 501 and the browser speaks with its own
// Arabic voice.
const MAX_CHARS = 200;

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function onRequestPost({ request, env }) {
  if (!env.AI || !env.TTS_MODEL) {
    return Response.json({ error: 'tts_unavailable' }, { status: 501 });
  }
  let text;
  try {
    ({ text } = await request.json());
  } catch {
    return Response.json({ error: 'bad_json' }, { status: 400 });
  }
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_CHARS) {
    return Response.json({ error: 'bad_text' }, { status: 400 });
  }

  try {
    const result = await env.AI.run(env.TTS_MODEL, { prompt: text, text, lang: 'ar' });
    // Models answer either with a raw audio stream or with base64 audio.
    const body =
      result instanceof ReadableStream || result instanceof ArrayBuffer
        ? result
        : base64ToBytes(result?.audio ?? '');
    return new Response(body, {
      headers: { 'content-type': 'audio/mpeg', 'cache-control': 'private, max-age=3600' },
    });
  } catch (err) {
    console.error('tts failed', err);
    return Response.json({ error: 'tts_failed' }, { status: 502 });
  }
}
