// Treatment B, "Ledger" (the CoD / Battlefield score feed): small type right of the crosshair, no plate.
// Each kill writes one line, "+100  TWO DOWN"; a medal adds its own line under it, "+50  HEADSHOT", in
// the game's accent. A new line slides 8 px in from the left and fades in (140 ms); older lines step
// down and dim. The running total sits on top in the condensed numerals; at most three lines show. Everything leaves together
// 1.45 s after the last kill (220 ms fade). Nothing scales, nothing flashes.
(() => {
  const fx = window.__fx;
  const X = 640 + 46;
  const Y = 360 + 18;
  const LINE = 21;
  const HOLD = 1.45;
  const OUT = 0.22;
  const SCORE = { kill: 100, HEADSHOT: 50 };
  let tl;
  let root;
  let rows = [];
  let total;
  let rule;
  window.__treatment = {
    init(timeline) {
      tl = timeline;
      root = document.getElementById('root');
      const lines = [];
      for (const k of tl.kills) {
        lines.push({ t: k.t, pts: SCORE.kill, text: k.word, accent: false, streak: k.streak });
        k.medals.forEach((m, i) => lines.push({ t: k.t + 0.09 * (i + 1), pts: SCORE[m] || 50, text: m, accent: true }));
      }
      root.innerHTML = `<div class="abs" id="b-rule" style="left:${X - 10}px;top:${Y - 30}px;width:1px;height:0;background:rgba(236,234,230,0.35)"></div>
        <div class="abs" id="b-total" style="left:${X}px;top:${Y - 34}px;font-weight:600;font-stretch:62%;font-size:24px;letter-spacing:0.01em;
             font-variant-numeric:tabular-nums;text-shadow:0 1px 3px rgba(0,0,0,.65);opacity:0"></div>` +
        lines.map((l, i) => `<div class="abs b-row" data-i="${i}" style="left:${X}px;top:${Y}px;white-space:nowrap;opacity:0;display:flex;align-items:baseline;gap:9px;
             text-shadow:0 1px 3px rgba(0,0,0,.7)">
             <span style="font-weight:600;font-stretch:62%;font-size:15px;font-variant-numeric:tabular-nums;color:${l.accent ? '#4fe0bf' : 'rgba(236,234,230,0.92)'}">+${l.pts}</span>
             <span style="font-weight:600;font-stretch:75%;font-size:12px;letter-spacing:0.26em;color:${l.accent ? '#4fe0bf' : 'rgba(236,234,230,0.86)'}">${l.text}</span></div>`).join('');
      rows = [...root.querySelectorAll('.b-row')].map((node, i) => ({ node, ...lines[i] }));
      total = document.getElementById('b-total');
      rule = document.getElementById('b-rule');
    },
    render(t) {
      const shown = rows.filter((r) => r.t <= t);
      if (!shown.length) { total.style.opacity = 0; rule.style.height = '0px'; return; }
      const last = shown[shown.length - 1].t;
      const vout = 1 - fx.prog(t, last + HOLD, OUT);
      // newest line on top; each older line one step down and dimmer, at most four
      const order = [...shown].reverse();
      rows.forEach((r) => { if (r.t > t) r.node.style.opacity = 0; });
      order.forEach((r, i) => {
        const age = t - r.t;
        const enter = fx.out3(age / 0.14);
        // the slot a line sits in eases as newer lines arrive
        let slot = 0;
        for (let j = 0; j < i; j++) slot += fx.out3((t - order[j].t) / 0.16);
        const dim = i === 0 ? 1 : Math.max(0.35, 1 - 0.22 * slot);
        const gone = slot > 2.6 ? 1 - fx.clamp(slot - 2.6, 0, 0.4) / 0.4 : 1;
        r.node.style.opacity = (enter * dim * gone * vout).toFixed(3);
        r.node.style.transform = `translate(${(-8 * (1 - enter)).toFixed(2)}px, ${(slot * LINE).toFixed(2)}px)`;
      });
      const sum = shown.reduce((a, r) => a + r.pts, 0);
      const first = shown[0].t;
      total.textContent = `+${sum}`;
      total.style.opacity = (fx.out3((t - first) / 0.14) * vout).toFixed(3);
      rule.style.height = `${(fx.out3((t - first) / 0.22) * 26 * vout).toFixed(1)}px`;
    },
  };
})();
