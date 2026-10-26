"""Pre-generates the app's Arabic voice clips with Piper (runs offline).

Every piece the sentence builder can say (web/src/lexicon.json templates,
forms, display words and easy-gesture phrases) becomes one small MP3 in
web/public/voice/, listed in index.json. The browser plays them in sequence
when the device has no Arabic voice of its own, so speech never needs a
server.

    pip install piper-tts
    python make_voice.py /path/to/ar_JO-kareem-medium.onnx

Voice: rhasspy/piper-voices ar/ar_JO/kareem/medium on Hugging Face.
"""

import hashlib
import json
import subprocess
import sys
import tempfile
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


def main(model):
    OUT.mkdir(parents=True, exist_ok=True)
    index = {}
    with tempfile.TemporaryDirectory() as tmp:
        for text in units():
            name = hashlib.sha1(text.encode()).hexdigest()[:10] + '.mp3'
            index[text] = name
            if (OUT / name).exists():
                continue
            wav = Path(tmp) / 'clip.wav'
            subprocess.run(['python3', '-m', 'piper', '-m', model, '-f', str(wav)],
                           input=text.encode(), check=True, capture_output=True)
            # Trim edge silence so clips chain without gaps; mono MP3 is
            # small and plays everywhere, Safari included.
            subprocess.run([
                'ffmpeg', '-loglevel', 'error', '-y', '-i', str(wav),
                '-af', 'silenceremove=start_periods=1:start_threshold=-45dB,areverse,'
                       'silenceremove=start_periods=1:start_threshold=-45dB,areverse',
                '-ac', '1', '-ar', '22050', '-b:a', '48k', str(OUT / name),
            ], check=True)
    for stale in set(p.name for p in OUT.glob('*.mp3')) - set(index.values()):
        (OUT / stale).unlink()
    (OUT / 'index.json').write_text(json.dumps(index, ensure_ascii=False, indent=0, sort_keys=True))
    print(f'{len(index)} clips in {OUT}')


if __name__ == '__main__':
    main(sys.argv[1])
