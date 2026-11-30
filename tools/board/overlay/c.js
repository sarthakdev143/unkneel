// Treatment C, "Title" (a film title card, the Apex banner's calm): one line of widely tracked condensed
// capitals high in the centre (above the crosshair, clear of the weapon), revealed by a wipe, over a hairline that draws out from the middle. Under
// the hairline, small: the kill count, and a medal with its glyph. The rare tier (5 and up) turns the
// word and the hairline brass, nothing else. A new kill wipes the old word off to the right as the new one
// wipes in; out is the same wipe, 240 ms. No scale, no glow, no shake.
(() => {
  const fx = window.__fx;
  const CY = 236;
  const HOLD = 1.5;
  const OUT = 0.24;
  const SWAP = 0.12;
  let tl;
  let words = [];
  let line;
  let sub;
  let medal;
  window.__treatment = {
    init(timeline, { icons }) {
      tl = timeline;
      const root = document.getElementById('root');
      root.innerHTML = tl.kills.map((k, i) => `<div class="abs c-word" data-i="${i}" style="left:0;width:1280px;top:${CY - 30}px;text-align:center;white-space:nowrap;
            font-weight:600;font-stretch:62%;font-size:21px;letter-spacing:0.34em;text-indent:0.34em;line-height:28px;
            color:${k.streak >= 5 ? '#e2c27e' : '#eceae6'};text-shadow:0 1px 4px rgba(0,0,0,.65);clip-path:inset(0 100% 0 0)">${k.word}</div>`).join('') +
        `<div class="abs" id="c-line" style="left:640px;top:${CY + 4}px;width:0;height:1px;background:rgba(236,234,230,0.55)"></div>
         <div class="abs" id="c-sub" style="left:0;width:1280px;top:${CY + 12}px;display:flex;justify-content:center;align-items:center;gap:16px;opacity:0;
              font-weight:600;font-stretch:75%;font-size:11px;letter-spacing:0.3em;text-shadow:0 1px 3px rgba(0,0,0,.7)">
           <span id="c-count" style="color:rgba(236,234,230,0.62)"></span>
           <span id="c-medal" style="display:flex;align-items:center;gap:6px;color:#4fe0bf;opacity:0">
             <span class="icon" style="width:13px;height:13px">${fx.icon(icons.lorc_headshot)}</span><span id="c-medal-word"></span></span>
         </div>`;
      words = [...root.querySelectorAll('.c-word')];
      line = document.getElementById('c-line');
      sub = document.getElementById('c-sub');
      medal = document.getElementById('c-medal');
    },
    render(t) {
      const done = tl.kills.filter((k) => k.t <= t);
      words.forEach((w) => { w.style.clipPath = 'inset(0 100% 0 0)'; });
      if (!done.length) { line.style.width = '0px'; sub.style.opacity = 0; return; }
      const i = done.length - 1;
      const k = done[i];
      const since = t - k.t;
      const first = i === 0 || k.t - done[i - 1].t > HOLD + OUT;
      // the outgoing word wipes off to the right while the new one wipes in from the left
      if (!first) {
        const o = fx.out3(since / SWAP);
        if (o < 1) words[i - 1].style.clipPath = `inset(0 0 0 ${(o * 100).toFixed(2)}%)`;
      }
      const inP = fx.out3((since - (first ? 0 : 0.05)) / 0.26);
      const outP = fx.inout(fx.prog(since, HOLD, OUT));
      const w = words[i];
      if (outP > 0) w.style.clipPath = `inset(0 0 0 ${(outP * 100).toFixed(2)}%)`;
      else w.style.clipPath = `inset(0 ${((1 - inP) * 100).toFixed(2)}% 0 0)`;
      w.style.letterSpacing = `${(0.34 + 0.06 * (1 - inP)).toFixed(3)}em`;
      // the hairline: draws out from the centre on the first kill, widens a step with the streak
      const width = 120 + 14 * Math.min(6, k.streak);
      const lineIn = first ? fx.out3(since / 0.32) : 1;
      const grow = first ? 1 : fx.out3(since / 0.3);
      const prevW = first ? width : 120 + 14 * Math.min(6, done[i - 1].streak);
      const wNow = (prevW + (width - prevW) * grow) * lineIn * (1 - outP);
      line.style.width = `${wNow.toFixed(1)}px`;
      line.style.left = `${(640 - wNow / 2).toFixed(1)}px`;
      line.style.background = k.streak >= 5 ? 'rgba(214,179,106,0.85)' : 'rgba(236,234,230,0.55)';
      document.getElementById('c-count').textContent = `${k.streak} KILLS`;
      const subIn = fx.out3((since - 0.1) / 0.2);
      sub.style.opacity = ((first ? subIn : 1) * (1 - outP)).toFixed(3);
      document.getElementById('c-medal-word').textContent = k.medals.join('  ·  ');
      medal.style.opacity = k.medals.length ? fx.out3((since - 0.18) / 0.2).toFixed(3) : 0;
      medal.style.display = k.medals.length ? 'flex' : 'none';
    },
  };
})();
