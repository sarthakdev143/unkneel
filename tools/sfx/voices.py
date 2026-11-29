# The medal family's voices (CONTRACT 9.11; tools/sfx/medalRecipes.mjs): the announcer's words and
# the players' barks, synthesised offline on this machine by the open-source Piper engine. No cloud
# service, no account, no payment. tools/sfx/build.mjs --set medals then processes them (the
# announcer clean and powerful with a little plate, the barks over a radio).
#
#   python -m venv venv && venv/Scripts/python -m pip install piper-tts==1.8.0 vosk==0.3.45
#   venv/Scripts/python tools/sfx/voices.py --sources <dir> --models <dir> --asr <dir>
#   venv/Scripts/python tools/sfx/voices.py --asr <dir> --check client/public/audio-medals   (the shipped files)
#
# <models> holds the Piper voices (.onnx and .onnx.json, from huggingface.co/rhasspy/piper-voices):
# en_US-kristin-medium, en_US-john-medium, en_US-ljspeech-high, whose model cards say they were trained
# on public-domain recordings (sources.mjs). <asr> is an offline Vosk model (vosk-model-small-en-us-0.15,
# Apache 2.0), used only to choose takes. The lines below must stay medalRecipes.mjs's own
# ANNOUNCER_LINES and BARK_LINES (tests/audio-medals.test.js checks it).
#
# Casting blind: every line is synthesised in several takes (Piper's own noise and pacing); the ASR,
# constrained to the whole set of lines, says which line each take is. A take counts when it is told
# apart from every other line and its voiced length is sane; the first take that counts is kept.
import argparse, io, json, os, wave
import numpy as np
from piper import PiperVoice, SynthesisConfig
from vosk import Model, KaldiRecognizer, SetLogLevel

ANNOUNCER = {
    'unkneeled': ('Unkneeled!', 'un kneeled'), 'shutdown': ('Shutdown!', 'shut down'), 'triple_kill': ('Triple kill!', 'triple kill'),
    'quad_kill': ('Quad kill!', 'quad kill'), 'massacre': ('Massacre!', 'massacre'), 'first_blood': ('First blood!', 'first blood'),
    'streak_5': ('Unstoppable!', 'unstoppable'), 'streak_6': ('Dominating!', 'dominating'), 'streak_7': ('Relentless!', 'relentless'),
    'streak_8': ('Unkneelable!', 'un kneel able'), 'streak_9': ('Untouchable!', 'untouchable'), 'streak_10': ('Legendary!', 'legendary'),
    'streak_15': ('Godlike!', 'godlike'), 'streak_20': ('Immortal!', 'immortal'), 'streak_25': ('Mythic!', 'mythic'),
}
# 'frag' is not in the small ASR's vocabulary: 'brag out' stands in for it as a label.
BARKS = {
    'reload': ('Reloading!', 'reloading'), 'frag': ('Frag out!', 'brag out'), 'down': ("I'm down!", "i'm down"),
    'rise': ('Back up!', 'back up'), 'kill': ('Got one!', 'got one'),
}
CAST = [('announcer', 'en_US-kristin-medium', ANNOUNCER), ('barks-a', 'en_US-john-medium', BARKS), ('barks-b', 'en_US-ljspeech-high', BARKS)]
# (length_scale, noise_scale, noise_w_scale) per take
TAKES = [(1.0, 0.45, 0.5), (0.9, 0.4, 0.5), (1.1, 0.5, 0.6), (0.95, 0.6, 0.7), (1.05, 0.3, 0.4), (0.85, 0.5, 0.6)]


def synth(voice, text, ls, ns, nw):
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as wf:
        voice.synthesize_wav(text, wf, syn_config=SynthesisConfig(length_scale=ls, noise_scale=ns, noise_w_scale=nw))
    buf.seek(0)
    with wave.open(buf, 'rb') as wf:
        sr = wf.getframerate()
        x = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    return x, sr


def voiced(x, sr):
    n = int(0.01 * sr)
    e = np.array([np.sqrt(np.mean(x[i:i + n] ** 2)) for i in range(0, len(x) - n, n)])
    on = np.where(e > 0.1 * e.max())[0]
    return float((on[-1] - on[0] + 1) * 0.01) if len(on) else 0.0


def check(shipped, asr):
    """The same blind ear on what ships (the built .webm, the radio chain on the barks): constrained to
    the lines (told apart?) and free (what a listener with no list would make of it)."""
    import subprocess
    for folder, prefix, lines in [('announcer', 'voice', ANNOUNCER), ('barks-a', 'bark', BARKS), ('barks-b', 'bark', BARKS)]:
        grammar = json.dumps([h for _, h in lines.values()] + ['[unk]'])
        for key, (text, label) in lines.items():
            name = f'voice-{key.replace("_", "-")}-1.webm' if prefix == 'voice' else f'bark-{key}-{folder[-1]}-1.webm'
            pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', os.path.join(shipped, name), '-f', 's16le', '-ac', '1', '-ar', '16000', '-'],
                                 capture_output=True, check=True).stdout
            got = []
            for g in (grammar, None):
                rec = KaldiRecognizer(asr, 16000, g) if g else KaldiRecognizer(asr, 16000)
                rec.AcceptWaveform(pcm)
                got.append(json.loads(rec.FinalResult()).get('text', ''))
            # a bark's squelch (the radio keying in and out) may be heard as a word of its own: [unk]
            words = got[0].split()
            if prefix == 'bark':
                words = [w for w in words if w != '[unk]']
            mark = 'ok ' if ' '.join(words) == label else 'NO '
            print(f'{mark}{name:28s} "{text}": told apart as "{got[0]}"; heard free as "{got[1]}"')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--sources')
    ap.add_argument('--models')
    ap.add_argument('--asr', required=True)
    ap.add_argument('--check', help='client/public/audio-medals: check the shipped lines instead of synthesising')
    a = ap.parse_args()
    SetLogLevel(-1)
    asr = Model(a.asr)
    if a.check:
        return check(a.check, asr)
    report = {}
    for folder, model, lines in CAST:
        voice = PiperVoice.load(os.path.join(a.models, f'{model}.onnx'))
        grammar = json.dumps([h for _, h in lines.values()] + ['[unk]'])
        out = os.path.join(a.sources, 'tts', folder)
        os.makedirs(out, exist_ok=True)
        report[folder] = {'voice': model, 'lines': {}}
        for key, (text, label) in lines.items():
            kept = None
            told = 0
            for ti, (ls, ns, nw) in enumerate(TAKES):
                x, sr = synth(voice, text, ls, ns, nw)
                t = np.arange(0, len(x) / sr, 1 / 16000)
                y = np.interp(t, np.arange(len(x)) / sr, x)
                rec = KaldiRecognizer(asr, 16000, grammar)
                rec.AcceptWaveform((np.clip(y, -1, 1) * 32767).astype(np.int16).tobytes())
                heard = json.loads(rec.FinalResult()).get('text', '')
                ok = heard == label and voiced(x, sr) < 0.85 + 0.28 * len(label.split())
                told += ok
                if kept is None and ok:
                    kept = (ti, x, sr, heard)
            if kept is None:
                raise SystemExit(f'{folder}/{key}: no take of "{text}" was told apart from the other lines')
            ti, x, sr, heard = kept
            with wave.open(os.path.join(out, f'{key}.wav'), 'wb') as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(sr)
                wf.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
            report[folder]['lines'][key] = {'text': text, 'told_apart': int(told), 'of': len(TAKES), 'kept_take': ti}
            print(f'{folder:10s} {key:12s} "{text}": {told}/{len(TAKES)} takes told apart, kept take {ti}')
    with open(os.path.join(a.sources, 'tts', 'cast.json'), 'w') as f:
        json.dump(report, f, indent=1)


if __name__ == '__main__':
    main()
