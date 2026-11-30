"""Candidate board: announcer lines. Runs on a GitHub runner (tools/board/run.sh voice), never on the laptop
that hosts the game. Every line is a real recorded human voice from a CC0 / CC BY source (voice.json);
nothing is synthesised and no words are spliced. A speech recogniser (faster-whisper) finds each line inside
a compilation and checks every final cut says the words it should; its transcript goes on the board.

  python3 -I tools/board/voice.py tools/board/voice.json board-out
"""
import json, os, re, subprocess, sys, glob, difflib
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import audio as A  # noqa: E402  (fetch, decode, write_wav, ebur, gain_to, encode, env_db, fade_curve)

SR = A.SR


def silences(path, noise='-38dB', d=0.22):
    r = subprocess.run(['ffmpeg', '-nostdin', '-i', path, '-af', f'silencedetect=noise={noise}:d={d}', '-f', 'null', '-'], capture_output=True)
    log = r.stderr.decode('utf-8', 'replace')
    st = [float(x) for x in re.findall(r'silence_start: (-?[\d.]+)', log)]
    en = [float(x) for x in re.findall(r'silence_end: ([\d.]+)', log)]
    return st, en


def segments(path, dur):
    """non-silent stretches [(a, b)] between detected silences"""
    st, en = silences(path)
    segs, cur = [], 0.0
    for s, e in zip(st, en + [dur] * (len(st) - len(en))):
        if s - cur > 0.15:
            segs.append((max(0.0, cur), s))
        cur = e
    if dur - cur > 0.15:
        segs.append((cur, dur))
    return segs


def norm(s):
    return re.sub(r'[^a-z0-9 ]', '', s.lower()).strip()


def main(spec_path, out):
    spec = json.load(open(spec_path))
    from faster_whisper import WhisperModel
    model = WhisperModel('base.en', device='cpu', compute_type='int8')

    def hear(path):
        # decoded here (16 kHz mono float) and handed over as samples: newer PyAV builds break faster-whisper's own decoder
        raw = subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', '16000', '-'], check=True, capture_output=True).stdout
        pcm = np.frombuffer(raw, dtype=np.float32)
        segs, _ = model.transcribe(pcm, beam_size=5, language='en', vad_filter=False)
        return ' '.join(s.text.strip() for s in segs).strip()

    src_dir = os.path.join(out, 'voice-src')
    os.makedirs(src_dir, exist_ok=True)
    dst = os.path.join(out, 'board')
    os.makedirs(dst, exist_ok=True)
    files = {}
    for sid, s in spec['sources'].items():
        d = os.path.join(src_dir, sid)
        os.makedirs(d, exist_ok=True)
        p = os.path.join(d, os.path.basename(s['url'].split('?')[0]).replace('%20', ' '))
        try:
            A.fetch(s['url'], p)
            if p.endswith('.7z') or p.endswith('.zip'):
                subprocess.run(['7z', 'x', '-y', f'-o{d}/x', p], check=True, capture_output=True)
            files[sid] = d
        except Exception as e:  # one bad source must not sink the others
            print('SOURCE FAIL', sid, repr(e))
    report = {'segments': {}, 'takes': []}
    # compilations: cut into segments and transcribe each, so a line is found by what is said in it
    comp = {}
    for sid, s in spec['sources'].items():
        if s.get('compilation') and sid in files:
            p = glob.glob(os.path.join(files[sid], '*.mp3'))[0]
            x = A.decode(p)
            dur = len(x) / SR
            segs = segments(p, dur)
            rows = []
            for i, (a, b) in enumerate(segs):
                tmp = os.path.join(out, f'_seg.wav')
                A.write_wav(tmp, x[int(a * SR): int(b * SR)])
                rows.append({'i': i, 'a': round(a, 3), 'b': round(b, 3), 'text': hear(tmp)})
            comp[sid] = (p, x, rows)
            report['segments'][sid] = rows
            for r in rows:
                print(f"{sid} {r['i']:2d} {r['a']:7.2f}-{r['b']:7.2f} {r['text']}")
    for t in spec['takes']:
      try:
        s = spec['sources'][t['src']]
        if s.get('compilation'):
            p, x, rows = comp[t['src']]
            want = norm(t['say'])
            best = max(rows, key=lambda r: difflib.SequenceMatcher(None, norm(r['text']), want).ratio() - 0.02 * abs(r['a'] - t.get('near', r['a'])))
            a, b = best['a'] - 0.03, best['b'] + 0.12
            y = x[int(max(0, a) * SR): int(min(len(x) / SR, b) * SR)].copy()
        else:
            path = glob.glob(os.path.join(files[t['src']], 'x', '**', t['file_in']), recursive=True)[0]
            y = A.decode(path)
            e, n = A.env_db(y.mean(axis=1))
            on = np.nonzero(e > e.max() - 40)[0]
            a, b = max(0, on[0] * n / SR - 0.03), min(len(y) / SR, on[-1] * n / SR + 0.12)
            y = y[int(a * SR): int(b * SR)].copy()
        y = y.mean(axis=1, keepdims=True)
        fi, fo = int(0.005 * SR), int(min(0.08 * SR, len(y) * 0.3))
        y[:fi] *= np.linspace(0, 1, fi)[:, None]
        y[-fo:] *= A.fade_curve(fo)[:, None]
        y, lv = A.gain_to(y, t.get('target', -16.0), 'M')
        f = os.path.join(dst, t['file'])
        A.encode(y, f, 96)
        heard = hear(f)
        ok = difflib.SequenceMatcher(None, norm(heard), norm(t['say'])).ratio()
        r = {**t, 'heard': heard, 'match': round(ok, 2), 'dur': round(len(y) / SR, 2), **lv, 'bytes': os.path.getsize(f)}
        report['takes'].append(r)
        print(f"{t['file']:28} say '{t['say']}' heard '{heard}' match {ok:.2f} {r['dur']}s M {lv['mmax']}")
      except Exception as e:
        print('TAKE FAIL', t['file'], repr(e))
    json.dump(report, open(os.path.join(out, 'voice.json'), 'w'), indent=1)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
