"""Pre-generates the app's Arabic voice clips (offline at build time).

Every piece the sentence builder can say (web/src/lexicon.json templates,
forms, display words and easy-gesture phrases) becomes one small MP3 in
web/public/voice/, listed in index.json. The browser plays these clips, so
speaking never needs a server and no key ever reaches the browser.

    python make_voice.py openai                 # OPENAI_API_KEY; ~2,000 characters in all, a few cents
    python make_voice.py elevenlabs             # ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID
    python make_voice.py piper /path/to/ar_JO-kareem-medium.onnx   # free, offline, robotic

Options by environment: OPENAI_TTS_VOICE (default "onyx"),
ELEVENLABS_MODEL (default "eleven_multilingual_v2").
Clip names hash the voice and the text, so switching voice regenerates all
clips and rerunning only makes missing ones.
"""

import hashlib
import json
import os
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB = ROOT.parent / 'web'
OUT = WEB / 'public/voice'


def units():
    lexicon = json.loads((WEB / 'src/lexicon.json').read_text())
    texts = set(lexicon['templates'].values())
    texts |= {s['form'] for s in lexicon['signs'].values()}
    texts |= {s['word'] for s in lexicon['signs'].values()}
    texts |= set(lexicon['gestures'].values())
    return sorted(texts)


# What the voice is asked to say for a unit: numbers and letters by name
# (a bare "5" or "ق" comes out as noise), and a full stop so a single word
# is spoken whole instead of clipped.
NUMBERS = ['صفر', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة']
LETTERS = {
    'ا': 'ألف', 'أ': 'ألف', 'إ': 'ألف', 'آ': 'ألف ممدودة', 'ب': 'باء', 'ت': 'تاء', 'ث': 'ثاء',
    'ج': 'جيم', 'ح': 'حاء', 'خ': 'خاء', 'د': 'دال', 'ذ': 'ذال', 'ر': 'راء', 'ز': 'زاي', 'س': 'سين',
    'ش': 'شين', 'ص': 'صاد', 'ض': 'ضاد', 'ط': 'طاء', 'ظ': 'ظاء', 'ع': 'عين', 'غ': 'غين', 'ف': 'فاء',
    'ق': 'قاف', 'ك': 'كاف', 'ل': 'لام', 'م': 'ميم', 'ن': 'نون', 'ه': 'هاء', 'و': 'واو', 'ي': 'ياء',
    'ى': 'ألف مقصورة', 'ة': 'تاء مربوطة', 'ء': 'همزة', 'ؤ': 'واو همزة', 'ئ': 'ياء همزة', 'ال': 'أل',
}


def spoken(text):
    if text.isdigit() and int(text) < len(NUMBERS):
        text = NUMBERS[int(text)]
    text = LETTERS.get(text, text)
    return text if text[-1] in '.،؟!' else text + '.'


def post(url, headers, body):
    req = urllib.request.Request(url, json.dumps(body).encode(), {'Content-Type': 'application/json', **headers})
    with urllib.request.urlopen(req, timeout=60) as res:
        return res.read()


def openai_voice():
    key = os.environ['OPENAI_API_KEY']
    voice = os.environ.get('OPENAI_TTS_VOICE', 'onyx')

    def say(text, out):
        out.write_bytes(post('https://api.openai.com/v1/audio/speech', {'Authorization': f'Bearer {key}'}, {
            'model': 'gpt-4o-mini-tts', 'voice': voice, 'input': text, 'response_format': 'mp3',
            'instructions': 'Speak Modern Standard Arabic clearly and warmly, at a calm pace, '
                            'like a helpful clinic receptionist. Pronounce every word fully.',
        }))
    return f'openai:{voice}', say


def elevenlabs_voice():
    key = os.environ['ELEVENLABS_API_KEY']
    voice = os.environ['ELEVENLABS_VOICE_ID']
    model = os.environ.get('ELEVENLABS_MODEL', 'eleven_multilingual_v2')

    def say(text, out):
        out.write_bytes(post(f'https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=mp3_44100_64',
                             {'xi-api-key': key}, {'text': text, 'model_id': model, 'language_code': 'ar'}))
    return f'elevenlabs:{voice}:{model}', say


def piper_voice(model):
    def say(text, out):
        subprocess.run(['python3', '-m', 'piper', '-m', model, '-f', str(out)],
                       input=text.encode(), check=True, capture_output=True)
    return '', say  # '' keeps the names of clips made before voices were selectable


def main(provider, *args):
    voice_id, say = {'openai': openai_voice, 'elevenlabs': elevenlabs_voice, 'piper': piper_voice}[provider](*args)
    OUT.mkdir(parents=True, exist_ok=True)
    index = {}
    made = 0
    with tempfile.TemporaryDirectory() as tmp:
        for text in units():
            key = f'{voice_id}|{spoken(text)}' if voice_id else text
            name = hashlib.sha1(key.encode()).hexdigest()[:10] + '.mp3'
            index[text] = name
            if (OUT / name).exists():
                continue
            raw = Path(tmp) / 'clip'
            say(spoken(text) if voice_id else text, raw)
            # Trim edge silence so clips chain without gaps; mono MP3 is
            # small and plays everywhere, Safari included.
            subprocess.run([
                'ffmpeg', '-loglevel', 'error', '-y', '-i', str(raw),
                '-af', 'silenceremove=start_periods=1:start_threshold=-45dB,areverse,'
                       'silenceremove=start_periods=1:start_threshold=-45dB,areverse',
                '-ac', '1', '-ar', '22050', '-b:a', '48k', str(OUT / name),
            ], check=True)
            made += 1
    for stale in set(p.name for p in OUT.glob('*.mp3')) - set(index.values()):
        (OUT / stale).unlink()
    # "_voice" tells the browser whether these clips beat the device voice.
    index['_voice'] = voice_id or 'piper'
    (OUT / 'index.json').write_text(json.dumps(index, ensure_ascii=False, indent=0, sort_keys=True))
    print(f'{len(index) - 1} clips in {OUT} ({made} new, voice {voice_id or "piper"})')


if __name__ == '__main__':
    main(*sys.argv[1:])
