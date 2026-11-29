// Treatment A, "Emblem" (Valorant's restraint): one small emblem low in the centre, under the action.
// A thin ring split into five arcs fills one arc per kill of the life streak; the count sits inside it,
// and one quiet word under it names the step. A medal (HEADSHOT) is a second, smaller line with its
// glyph. In: a short settle (scale 1.18 -> 1, 160 ms, ease-out); a new arc draws in 200 ms; one faint
// ring breathes out once. Hold, then out in 260 ms. No bounce, no shake, no particles.
(() => {
  const fx = window.__fx;
  const CX = 640;
  const CY = 548;
  const R = 27;
  const HOLD = 1.45;
  const OUT = 0.26;
  let tl;
  let el;
  const arcs = [];
  function arcPath(i, n) {
    const gap = 0.16;
    const a0 = -Math.PI / 2 + (i / n) * Math.PI * 2 + gap / 2;
    const a1 = -Math.PI / 2 + ((i + 1) / n) * Math.PI * 2 - gap / 2;
    const p = (a) => `${(32 + R * Math.cos(a)).toFixed(2)} ${(32 + R * Math.sin(a)).toFixed(2)}`;
    return `M ${p(a0)} A ${R} ${R} 0 0 1 ${p(a1)}`;
  }
  window.__treatment = {
    init(timeline, { icons }) {
      tl = timeline;
      const root = document.getElementById('root');
      root.innerHTML = `
        <div class="abs" id="a-wrap" style="left:${CX - 32}px;top:${CY - 32}px;width:64px;height:64px;transform-origin:50% 50%;opacity:0">
          <svg viewBox="0 0 64 64" width="64" height="64" style="overflow:visible">
            <circle id="a-breath" cx="32" cy="32" r="${R}" fill="none" stroke="rgba(236,234,230,0.5)" stroke-width="1"/>
            <circle cx="32" cy="32" r="${R - 6}" fill="rgba(8,10,12,0.38)"/>
            ${[0, 1, 2, 3, 4].map((i) => `<path d="${arcPath(i, 5)}" fill="none" stroke="rgba(236,234,230,0.22)" stroke-width="2.2" stroke-linecap="butt"/>`).join('')}
            ${[0, 1, 2, 3, 4].map((i) => `<path class="a-arc" d="${arcPath(i, 5)}" fill="none" stroke="#eceae6" stroke-width="2.2" stroke-linecap="butt" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="1"/>`).join('')}
          </svg>
          <div id="a-num" class="abs" style="left:0;top:0;width:64px;height:64px;display:flex;align-items:center;justify-content:center;
               font-weight:600;font-stretch:62%;font-size:26px;letter-spacing:0.01em;font-variant-numeric:tabular-nums;text-shadow:0 1px 2px rgba(0,0,0,.6)"></div>
        </div>
        <div class="abs" id="a-word" style="left:0;width:1280px;top:${CY + 38}px;text-align:center;font-weight:600;font-stretch:75%;font-size:13px;
             letter-spacing:0.34em;text-indent:0.34em;color:rgba(236,234,230,0.86);text-shadow:0 1px 3px rgba(0,0,0,.7);opacity:0"></div>
        <div class="abs" id="a-medal" style="left:0;width:1280px;top:${CY + 60}px;display:flex;justify-content:center;align-items:center;gap:7px;opacity:0">
          <span class="icon" style="width:15px;height:15px;color:#4fe0bf">${fx.icon(icons.lorc_headshot)}</span>
          <span id="a-medal-word" style="font-weight:600;font-stretch:75%;font-size:12px;letter-spacing:0.3em;color:#4fe0bf;text-shadow:0 1px 3px rgba(0,0,0,.7)"></span>
        </div>`;
      el = {
        wrap: document.getElementById('a-wrap'), breath: document.getElementById('a-breath'), num: document.getElementById('a-num'),
        word: document.getElementById('a-word'), medal: document.getElementById('a-medal'), medalWord: document.getElementById('a-medal-word'),
      };
      arcs.push(...document.querySelectorAll('.a-arc'));
    },
    render(t) {
      const done = tl.kills.filter((k) => k.t <= t);
      if (!done.length) { el.wrap.style.opacity = 0; el.word.style.opacity = 0; el.medal.style.opacity = 0; return; }
      const k = done[done.length - 1];
      const prev = done.length > 1 ? done[done.length - 2] : null;
      const since = t - k.t;
      const first = !prev || k.t - prev.t > HOLD + OUT;
      // visibility envelope of the whole emblem
      const vin = first ? fx.out3(since / 0.12) : 1;
      const vout = 1 - fx.prog(since, HOLD, OUT);
      const vis = vin * vout;
      const s = 1 + 0.18 * (1 - fx.out5(since / 0.16));
      el.wrap.style.opacity = vis;
      el.wrap.style.transform = `translateY(${(1 - vout) * 4}px) scale(${s})`;
      // arcs: previous streak full, the new ones draw in
      const before = prev && !first ? Math.min(5, prev.streak) : Math.min(5, Math.max(0, k.streak - 1));
      const now = Math.min(5, k.streak);
      const draw = fx.out3((since - 0.04) / 0.2);
      arcs.forEach((a, i) => {
        let f = 0;
        if (i < before) f = 1;
        else if (i < now) f = fx.clamp(draw * (now - before) - (i - before));
        a.setAttribute('stroke-dashoffset', (1 - f).toFixed(3));
        a.setAttribute('stroke', k.streak >= 5 ? '#d6b36a' : '#eceae6');
      });
      // one breath ring
      const b = fx.prog(since, 0.02, 0.5);
      el.breath.setAttribute('r', (R + 14 * fx.out3(b)).toFixed(2));
      el.breath.setAttribute('stroke-opacity', (0.55 * (1 - b) * (b > 0 ? 1 : 0)).toFixed(3));
      el.num.textContent = String(k.streak);
      el.num.style.color = k.streak >= 5 ? '#e7c77f' : '#eceae6';
      // the word: fades in after the emblem settles, crossfades on a new kill
      const w = fx.out3((since - 0.06) / 0.18) * vout;
      el.word.textContent = k.word;
      el.word.style.opacity = w;
      el.word.style.transform = `translateY(${(1 - fx.out3((since - 0.06) / 0.18)) * 3}px)`;
      const m = k.medals.length ? fx.out3((since - 0.16) / 0.18) * vout : 0;
      el.medalWord.textContent = k.medals.join('  ·  ');
      el.medal.style.opacity = m;
      el.medal.style.transform = `translateY(${(1 - fx.out3((since - 0.16) / 0.18)) * 3}px)`;
    },
  };
})();
