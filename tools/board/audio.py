"""Candidate board audio: survey and build. Runs on a GitHub runner (tools/board/run.sh), never on the
laptop that hosts the game. Every sound is a real recording fetched from its public source at run time
(sources.json); nothing is synthesised. Processing is limited to trim, fades, gain (loudness matching)
and, for music, a short crossfade at the loop seam.

  python3 -I tools/board/audio.py survey tools/board/sources.json board-out
      downloads every source, measures it and draws a waveform + spectrogram card for it;
      writes survey.json and sheets/<group>-<n>.png (cards tiled, for screening by eye)
  python3 -I tools/board/audio.py build  tools/board/sources.json board-out
      cuts the board's candidates (board.json next to sources.json) and writes the mp3s + build.json

Loudness: short hits are measured by their momentary maximum (BS.1770 400 ms window, LUFS-M max, read
from ffmpeg's ebur128 filter on the clip padded with silence): integrated LUFS gates on 400 ms blocks and
means little for a 300 ms sound. Music and voice are matched by integrated LUFS (LUFS-I).
"""
import json, os, re, subprocess, sys, urllib.request, math, tempfile
import numpy as np
from PIL import Image, ImageDraw, ImageFont

SR = 48000
UA = {'User-Agent': 'Mozilla/5.0 (candidate-board)'}


def sh(args, **kw):
    return subprocess.run(args, check=True, capture_output=True, **kw)


def fetch(url, path):
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as r, open(path + '.part', 'wb') as f:
        while True:
            b = r.read(1 << 16)
            if not b:
                break
            f.write(b)
    os.replace(path + '.part', path)


def decode(path, channels=None, af=None):
    """float32 [n, ch] at 48 kHz (af: an optional ffmpeg EQ filter, e.g. a high-pass)"""
    args = ['ffmpeg', '-nostdin', '-loglevel', 'error', '-i', path] + (['-af', af] if af else []) + ['-f', 'f32le', '-acodec', 'pcm_f32le', '-ar', str(SR)]
    if channels:
        args += ['-ac', str(channels)]
    probe = sh(['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', path]).stdout.decode().strip()
    ch = channels or max(1, min(2, int(probe.split(',')[0] or 1)))
    if not channels:
        args += ['-ac', str(ch)]
    raw = sh(args + ['-']).stdout
    x = np.frombuffer(raw, dtype=np.float32).reshape(-1, ch)
    return x


def write_wav(path, x):
    x = np.ascontiguousarray(x.astype(np.float32))
    p = subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', str(x.shape[1]), '-i', '-', path], input=x.tobytes(), check=True)


def ebur(x, pad=0.45):
    """(momentary max LUFS, integrated LUFS or None, true peak dBTP)"""
    tmp = os.path.join(tempfile.gettempdir(), '_ebur.wav')
    y = np.concatenate([x, np.zeros((int(pad * SR), x.shape[1]), np.float32)])
    write_wav(tmp, y)
    r = subprocess.run(['ffmpeg', '-nostdin', '-nostats', '-i', tmp, '-filter_complex', 'ebur128=framelog=info:peak=true', '-f', 'null', '-'], capture_output=True)
    log = r.stderr.decode('utf-8', 'replace')
    ms = [float(m) for m in re.findall(r'M:\s*(-?[\d.]+|-inf)', log) if m != '-inf']
    mmax = max(ms) if ms else -120.0
    im = re.findall(r'I:\s*(-?[\d.]+) LUFS', log)
    integ = float(im[-1]) if im else None
    tp = re.findall(r'Peak:\s*(-?[\d.]+|-inf) dBFS', log)
    tpk = float(tp[-1]) if tp and tp[-1] != '-inf' else None
    return mmax, integ, tpk


def env_db(m, frame=0.005):
    n = int(frame * SR)
    k = len(m) // n
    if k == 0:
        return np.array([-120.0]), n
    e = np.sqrt(np.mean(m[: k * n].reshape(k, n) ** 2, axis=1) + 1e-12)
    return 20 * np.log10(e + 1e-12), n


def metrics(x):
    m = x.mean(axis=1)
    peak = float(np.max(np.abs(x)) + 1e-12)
    pk_db = 20 * math.log10(peak)
    thr = peak * 10 ** (-30 / 20)
    idx = np.nonzero(np.abs(m) > thr)[0]
    onset = int(idx[0]) if len(idx) else 0
    e, n = env_db(m)
    emax = float(e.max())
    ipk = int(np.argmax(e))

    def tail(db):
        above = np.nonzero(e > emax - db)[0]
        last = int(above[-1]) if len(above) else ipk
        return max(0.0, (last - ipk) * n / SR)

    seg = m[onset: onset + int(0.3 * SR)]
    seg_end = m[onset: onset + max(int(0.05 * SR), int((tail(60) + 0.05) * SR))]
    def bands(s):
        if len(s) < 2048:
            s = np.pad(s, (0, 2048 - len(s)))
        S = np.abs(np.fft.rfft(s * np.hanning(len(s)))) ** 2
        f = np.fft.rfftfreq(len(s), 1 / SR)
        tot = S.sum() + 1e-20
        return f, S, tot
    f, S, tot = bands(seg)
    cent = float((f * S).sum() / tot)
    f2, S2, tot2 = bands(seg_end)
    low = float(S2[f2 < 250].sum() / tot2)
    harsh = float(S2[(f2 >= 2000) & (f2 < 5000)].sum() / tot2)
    air = float(S2[f2 >= 8000].sum() / tot2)
    rms300 = 20 * math.log10(float(np.sqrt(np.mean(seg ** 2))) + 1e-12) if len(seg) else -120
    tailpart = e[int(len(e) * 0.85):]
    floor = float(np.median(tailpart)) if len(tailpart) else -120
    return {
        'dur': round(len(m) / SR, 3), 'ch': int(x.shape[1]), 'peak_db': round(pk_db, 1), 'onset_s': round(onset / SR, 4),
        'tail40_s': round(tail(40), 3), 'tail60_s': round(tail(60), 3), 'end_db': round(floor - emax, 1),
        'centroid_hz': int(cent), 'low_frac': round(low, 3), 'harsh_frac': round(harsh, 3), 'air_frac': round(air, 3),
        'rms300_db': round(rms300, 1),
    }


# ----------------------------------------------------------------- drawing
def cmap(v):
    """0..1 -> RGB, a dark-to-hot ramp"""
    stops = np.array([[0, 0, 0], [40, 10, 70], [130, 25, 110], [215, 70, 60], [250, 170, 50], [255, 250, 210]], float)
    p = np.clip(v, 0, 1) * (len(stops) - 1)
    i = np.minimum(p.astype(int), len(stops) - 2)
    t = (p - i)[..., None]
    return (stops[i] * (1 - t) + stops[i + 1] * t).astype(np.uint8)


def spectro(m, w, h, secs):
    nfft, hop = 2048, 256
    n = int(secs * SR)
    m = np.pad(m[:n], (0, max(0, n - len(m))))
    frames = 1 + max(0, (len(m) - nfft) // hop)
    win = np.hanning(nfft)
    idx = np.arange(nfft)[None, :] + hop * np.arange(frames)[:, None]
    X = np.abs(np.fft.rfft(m[idx] * win, axis=1)) + 1e-9
    db = 20 * np.log10(X)
    f = np.fft.rfftfreq(nfft, 1 / SR)
    fl = np.geomspace(40, 20000, h)
    bins = np.clip(np.searchsorted(f, fl), 1, len(f) - 1)
    D = db[:, bins].T[::-1]  # [h, frames], high freq on top
    cols = np.clip((np.arange(w) * frames / w).astype(int), 0, frames - 1)
    D = D[:, cols]
    top = db.max()
    v = (D - (top - 90)) / 90
    return Image.fromarray(cmap(v))


def card(sid, title, x, mt, secs=None, w=520):
    m = x.mean(axis=1)
    secs = secs or min(max(mt['dur'], 0.5), 4.0)
    H1, H2 = 70, 130
    img = Image.new('RGB', (w, 22 + H1 + H2 + 34), (14, 16, 19))
    d = ImageDraw.Draw(img)
    d.text((6, 4), f'{sid}  {title}'[:86], fill=(236, 234, 230))
    e, n = env_db(m)
    emax = e.max()
    cols = np.clip((np.arange(w) * (secs * SR / n) / w).astype(int), 0, len(e) - 1)
    pts = []
    for i, c in enumerate(cols):
        v = (e[c] - emax) if c < len(e) else -120
        y = 22 + int(min(1, -v / 60) * (H1 - 2))
        pts.append((i, y))
    for db in (20, 40):
        y = 22 + int(db / 60 * (H1 - 2))
        d.line([(0, y), (w, y)], fill=(50, 54, 60))
    d.line(pts, fill=(79, 224, 191))
    img.paste(spectro(m, w, H2, secs), (0, 22 + H1))
    for s in range(1, int(secs) + 1):
        xx = int(s / secs * w)
        d.line([(xx, 22), (xx, 22 + H1 + H2)], fill=(90, 90, 90))
    t = (f"{mt['dur']}s pk {mt['peak_db']} M {mt.get('mmax', '?')} I {mt.get('lufs_i', '-')} t40 {mt['tail40_s']} t60 {mt['tail60_s']} "
         f"c {mt['centroid_hz']}Hz low {mt['low_frac']} hrsh {mt['harsh_frac']} air {mt['air_frac']} end {mt['end_db']}")
    d.text((6, 22 + H1 + H2 + 4), t[:100], fill=(200, 200, 200))
    d.text((6, 22 + H1 + H2 + 18), t[100:200], fill=(200, 200, 200))
    return img


def sheets(cards, out, prefix, per=12, cols=2):
    os.makedirs(out, exist_ok=True)
    for k in range(0, len(cards), per):
        part = cards[k: k + per]
        cw, ch = part[0].size
        rows = (len(part) + cols - 1) // cols
        sheet = Image.new('RGB', (cw * cols, ch * rows), (0, 0, 0))
        for i, c in enumerate(part):
            sheet.paste(c, ((i % cols) * cw, (i // cols) * ch))
        sheet.save(os.path.join(out, f'{prefix}-{k // per + 1}.png'))


def tempo(m):
    """a rough BPM from onset-strength autocorrelation (a hint for loop lengths, not a fact)"""
    hop = 512
    nf = len(m) // hop
    if nf < 200:
        return None
    fr = m[: nf * hop].reshape(nf, hop)
    en = np.log1p(100 * np.sqrt((fr ** 2).mean(axis=1)))
    on = np.maximum(0, np.diff(en))
    on = on - on.mean()
    ac = np.correlate(on, on, 'full')[len(on) - 1:]
    fps = SR / hop
    lo, hi = int(fps * 60 / 180), int(fps * 60 / 60)
    lag = lo + int(np.argmax(ac[lo:hi]))
    return round(60 * fps / lag, 1)


# ------------------------------------------------------------------ survey
def cache_path(out, sid, src):
    ext = os.path.splitext(src['url'].split('?')[0])[1] or '.bin'
    return os.path.join(out, 'cache', sid + ext)


def survey(spec, out):
    os.makedirs(os.path.join(out, 'cache'), exist_ok=True)
    res, groups = {}, {}
    only = os.environ.get('BOARD_GROUP')
    for sid, src in spec['sources'].items():
        if only and src.get('group') != only:
            continue
        p = cache_path(out, sid, src)
        try:
            fetch(src['url'], p)
            x = decode(p)
        except Exception as e:
            print('FAIL', sid, e)
            res[sid] = {'error': str(e)}
            continue
        mt = metrics(x)
        long = mt['dur'] > 12
        if long:
            mt['mmax'], mt['lufs_i'], mt['tp'] = ebur(x, 0)
            m = x.mean(axis=1)
            mt['bpm_hint'] = tempo(m)
            # 1 s loudness-ish envelope for choosing loop regions
            e, n = env_db(m, 1.0)
            mt['env_1s'] = [round(float(v), 1) for v in e]
        else:
            mt['mmax'], mt['lufs_i'], mt['tp'] = ebur(x)
        res[sid] = mt
        title = src.get('title') or src.get('path', '').split('/')[-1]
        groups.setdefault(src.get('group', 'misc'), []).append(card(sid, title, x, mt, secs=min(mt['dur'], 400) if long else None))
        print(f"{sid:44} {mt['dur']:7.2f}s pk {mt['peak_db']:6.1f} M {mt['mmax']:6.1f} t40 {mt['tail40_s']:5.2f} c {mt['centroid_hz']:5d} low {mt['low_frac']:.2f} hrsh {mt['harsh_frac']:.2f}")
    for g, cs in groups.items():
        sheets(cs, os.path.join(out, 'sheets'), g)
    json.dump(res, open(os.path.join(out, 'survey.json'), 'w'), indent=1)


# ------------------------------------------------------------------- build
def fade_curve(n):
    return 0.5 * (1 + np.cos(np.linspace(0, math.pi, n)))  # raised cosine 1 -> 0


def cut(x, c, mt):
    """trim + fades for one candidate (seconds in source time)"""
    start = c.get('start')
    if start is None or start == 'onset':
        start = max(0.0, mt['onset_s'] - 0.004)
    elif start == 'attack':
        # the main strike: the first 5 ms frame within 12 dB of the loudest (skips a grace note or pre-noise)
        e, n = env_db(x.mean(axis=1))
        first = int(np.nonzero(e > e.max() - 12)[0][0])
        start = max(0.0, first * n / SR - 0.006)
    end = c.get('end')
    if end is None or end == 'auto':
        # the sound's own tail to -50 dB below its peak (plus a breath), capped by max
        m = x.mean(axis=1)
        e, n = env_db(m)
        emax = e.max()
        above = np.nonzero(e > emax - 50)[0]
        end = (above[-1] * n / SR + 0.03) if len(above) else len(m) / SR
    end = min(end, start + c.get('max', 99), len(x) / SR)
    y = x[int(start * SR): int(end * SR)].copy()
    fi = int(c.get('fade_in_ms', 2) * SR / 1000)
    if fi > 1:
        y[:fi] *= np.linspace(0, 1, fi)[:, None]
    fo = int(min(c.get('fade_out_ms', 120) * SR / 1000, len(y) * c.get('fade_frac', 0.4)))
    if fo > 1:
        y[-fo:] *= fade_curve(fo)[:, None]
    return y, start, end


def onset_near(x, t, win):
    """the strongest onset (10 ms energy rise) within +-win s of t: a downbeat to start a loop on"""
    m = x.mean(axis=1)
    hop = int(0.01 * SR)
    a, b = max(0, int((t - win) * SR)), min(len(m), int((t + win) * SR))
    seg = m[a:b]
    k = len(seg) // hop
    if k < 3:
        return t
    e = np.log1p(1000 * np.sqrt((seg[: k * hop].reshape(k, hop) ** 2).mean(axis=1)))
    rise = np.diff(e)
    i = int(np.argmax(rise)) + 1
    return (a + i * hop) / SR - 0.005


def loop_cut(x, c):
    """a loop region [a, b) with the seam crossfaded: the tail past b is mixed into the head.
    With bpm + bars + near: a starts on the strongest onset near `near`, b = a + bars of 4 beats."""
    if 'bpm' in c:
        beat = 60.0 / c['bpm']
        a = onset_near(x, c['near'], beat / 2)
        b = a + c['bars'] * 4 * beat
        c['loop'] = [round(a, 3), round(b, 3)]
    a, b = c['loop'][0], c['loop'][1]
    xf = int(c.get('xfade_ms', 40) * SR / 1000)
    A, B = int(a * SR), int(b * SR)
    y = x[A:B].copy()
    if c.get('once'):
        # an excerpt heard once (the final-minute build): faded in and out, no seam
        fi, fo = int(c.get('fade_in_ms', 400) * SR / 1000), int(c.get('fade_out_ms', 2500) * SR / 1000)
        y[:fi] *= (1 - fade_curve(fi))[:, None]
        y[-fo:] *= fade_curve(fo)[:, None]
        return y
    if B + xf <= len(x) and xf > 0:
        t = np.linspace(0, 1, xf)[:, None]
        y[:xf] = y[:xf] * np.sqrt(t) + x[B:B + xf] * np.sqrt(1 - t)
    return y


def align_lag(xr, x, a, b, search=2.0):
    """seconds to add to [a, b) in x so it lines up with [a, b) in xr (log-energy envelopes, 10 ms hops)"""
    hop = int(0.01 * SR)

    def env(z, t0, t1):
        m = z.mean(axis=1)[max(0, int(t0 * SR)): int(t1 * SR)]
        k = len(m) // hop
        e = np.log1p(1000 * np.sqrt((m[: k * hop].reshape(k, hop) ** 2).mean(axis=1)))
        return (e - e.mean()) / (e.std() + 1e-9)
    r = env(xr, a, b)
    s = env(x, a - search, b + search)
    n = len(r)
    best, lag = -9, 0.0
    for i in range(0, len(s) - n + 1):
        v = float(np.dot(r, s[i:i + n]) / n)
        if v > best:
            best, lag = v, (i * hop) / SR - search
    return round(lag, 3), round(best, 3)


def gain_to(y, target, by, ceiling=-1.0):
    mmax, integ, tp = ebur(y, 0.45 if by == 'M' else 0)
    cur = mmax if by == 'M' else (integ if integ is not None else mmax)
    g = target - cur
    pk = 20 * math.log10(float(np.max(np.abs(y))) + 1e-12)
    limited = False
    if pk + g > ceiling:
        g = ceiling - pk
        limited = True
    y = y * (10 ** (g / 20))
    mmax2, integ2, tp2 = ebur(y, 0.45 if by == 'M' else 0)
    return y, {'gain_db': round(g, 1), 'mmax': round(mmax2, 1), 'lufs_i': integ2, 'peak_db': round(pk + g, 1), 'tp': tp2, 'peak_limited': limited}


def encode(y, path, kbps):
    tmp = os.path.join(tempfile.gettempdir(), '_enc.wav')
    write_wav(tmp, y)
    sh(['ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-i', tmp, '-c:a', 'libmp3lame', '-b:a', f'{kbps}k', '-ar', '44100', path])


def build(spec, board, out):
    dst = os.path.join(out, 'board')
    os.makedirs(dst, exist_ok=True)
    os.makedirs(os.path.join(out, 'cache'), exist_ok=True)
    results, cards = [], {}
    loops, decoded = {}, {}
    for c in board['candidates']:
        src = spec['sources'][c['src']]
        p = cache_path(out, c['src'], src)
        fetch(src['url'], p)
        x = decode(p, af=f"highpass=f={c['hp']}:poles=2" if c.get('hp') else None)
        kind = c.get('kind', 'sfx')
        align = None
        if kind == 'music':
            if c.get('align_to') in loops:
                # the same piece with another layer: start at the reference take's loop, shifted by the measured lag
                ra, rb = loops[c['align_to']]
                lag, corr = align_lag(decoded[c['align_to']], x, ra, rb)
                c.pop('bpm', None)
                c['loop'] = [round(ra + lag, 3), round(rb + lag, 3)]
                align = {'to': c['align_to'], 'lag_s': lag, 'corr': corr}
            y = loop_cut(x, c)
            st, en = c['loop']
            loops[c['src']] = c['loop']
            decoded[c['src']] = x
        else:
            y, st, en = cut(x, c, metrics(x))
        if c.get('mono'):
            y = y.mean(axis=1, keepdims=True)
        by = 'M' if kind == 'sfx' else 'I'
        target = c.get('target', {'sfx': -18.0, 'voice': -18.0, 'music': -18.0}[kind])
        y, lv = gain_to(y, target, by)
        name = c['file']
        kbps = c.get('kbps', 128 if kind == 'music' else (96 if kind == 'voice' else 128))
        encode(y, os.path.join(dst, name), kbps)
        mt = metrics(y)
        r = {'file': name, 'slot': c['slot'], 'letter': c['letter'], 'src': c['src'], 'kind': kind,
             'in_s': round(float(st), 3), 'out_s': round(float(en), 3), 'target': target, 'by': 'LUFS-M max' if by == 'M' else 'LUFS-I', **lv,
             'dur': mt['dur'], 'tail40_s': mt['tail40_s'], 'centroid_hz': mt['centroid_hz'], 'low_frac': mt['low_frac'], 'harsh_frac': mt['harsh_frac'],
             'bytes': os.path.getsize(os.path.join(dst, name)), 'align': align}
        results.append(r)
        cards.setdefault(c['slot'].split(':')[0], []).append(card(f"{c['slot']} {c['letter']}", c['src'], y, {**mt, 'mmax': lv['mmax'], 'lufs_i': lv['lufs_i']},
                                                                     secs=min(mt['dur'], 60) if kind == 'music' else None))
        print(f"{name:34} {r['dur']:6.2f}s {r['by']} {lv['mmax'] if by == 'M' else lv['lufs_i']} gain {lv['gain_db']} pk {lv['peak_db']} {'LIMITED' if lv['peak_limited'] else ''}")
    for g, cs in cards.items():
        sheets(cs, os.path.join(out, 'sheets-build'), g, per=12)
    json.dump(results, open(os.path.join(out, 'build.json'), 'w'), indent=1)


if __name__ == '__main__':
    mode, spec_path, out = sys.argv[1], sys.argv[2], sys.argv[3]
    spec = json.load(open(spec_path))
    os.makedirs(out, exist_ok=True)
    if mode == 'survey':
        survey(spec, out)
    else:
        board = json.load(open(os.path.join(os.path.dirname(spec_path), 'board.json')))
        build(spec, board, out)
