// POST /api/sentence  { words: ["مريض", "صداع"] }  →  { sentence, source }
//
// Turns a sequence of recognized sign words into one natural Arabic
// sentence with a Workers AI model. Only words from the model's vocabulary
// are accepted, so the endpoint cannot be used as a general chatbot.
import labels from '../../public/model/labels.json';

const VOCAB = new Set(labels.map((l) => l.word));
const MAX_WORDS = 12;

const SYSTEM = `أنت تساعد شخصاً أصمّ يتكلم بلغة الإشارة العربية.
تصلك كلمات الإشارة بالترتيب الذي قالها به. لغة الإشارة لا تستعمل حروف الجر ولا تصريف الأفعال.
اكتب جملة عربية فصحى بسيطة وقصيرة بصيغة المتكلم تنقل المعنى نفسه.
لا تضف معلومات غير موجودة في الكلمات، ولا تشرح، ولا تضع علامات تنصيص.
أعد الجملة فقط في سطر واحد.`;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

/** Keeps the model's answer to one short line of text. */
function clean(text) {
  const line = String(text ?? '')
    .split('\n')
    .map((s) => s.trim())
    .find(Boolean) ?? '';
  return line.replace(/^["'«“]+|["'»”]+$/g, '').slice(0, 160);
}

export async function onRequestPost({ request, env }) {
  let words;
  try {
    ({ words } = await request.json());
  } catch {
    return json({ error: 'bad_json' }, 400);
  }
  if (!Array.isArray(words) || words.length === 0 || words.length > MAX_WORDS) {
    return json({ error: 'bad_words' }, 400);
  }
  if (!words.every((w) => typeof w === 'string' && VOCAB.has(w))) {
    return json({ error: 'unknown_word' }, 400);
  }

  const fallback = words.join(' ');
  if (words.length === 1 || !env.AI) {
    return json({ sentence: fallback, source: 'words' });
  }

  try {
    const result = await env.AI.run(env.LLM_MODEL, {
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: words.join(' ، ') },
      ],
      max_tokens: 80,
      temperature: 0.2,
    });
    const sentence = clean(result?.response);
    return json(sentence ? { sentence, source: 'ai' } : { sentence: fallback, source: 'words' });
  } catch (err) {
    console.error('sentence model failed', err);
    return json({ sentence: fallback, source: 'words' });
  }
}
