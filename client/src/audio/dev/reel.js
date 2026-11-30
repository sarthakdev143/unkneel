// Dev only: the scenes of the rec-world listening reel (tools/sfx/reel.mjs), each played through the real
// engine (offline.js renderOffline: player, voices, panners, distance, reverb, dynamics) the way the wiring
// plays them in a match. The harness renders each twice: with today's sounds (the world synthesised) and with
// the world's recordings, so the two halves differ only in the files.

import { heartbeat, breathing, explosionLayers, muffleHz, healthMuffle } from '../mix.js';

const IMPACTS = ['stone', 'metal', 'wood', 'glass', 'dirt'];

/** name -> { seconds, beds?: [[slot, id, gain]], script({player, graph, bank, at}) } */
export const REEL_SCENES = {
  // a round into each of five materials, 6 m ahead, a little left to right
  impacts: {
    seconds: 3.1,
    script({ player, bank, at }) {
      IMPACTS.forEach((m, i) => at(0.25 + i * 0.55, (d) => player.emit(bank.get(`impact:${m}`), true, -2 + i, 0.8, -6, 1, 1, d, 0, 1, 0, null)));
    },
  },
  // three rounds from a rifle 80 m off to the front right pass the listener: the crack and the whizz at the
  // closest point (as NEAR_MISS plays them), then the report arriving late
  nearmiss: {
    seconds: 3.4,
    script({ player, bank, at }) {
      const crack = bank.get('crack');
      const whizz = bank.get('whizz');
      for (let i = 0; i < 3; i++) {
        at(0.2 + i * 0.9, (d) => {
          const x = i === 1 ? -1.2 : 1.4;
          player.emit(crack, true, x, 1.7, -0.6, 1, 1, d, 0, 1, 0, null);
          player.emit(whizz, true, x, 1.7, -0.6, 0.6, 1, d + 0.012, 0, 1, 0, null);
          player.shotRemote('kr7', 3, 45, 1.6, -66, d + 0.02);
        });
      }
    },
  },
  // a frag 10 m off, then one 250 m off (late by the distance, as EXPLOSION plays them)
  frags: {
    seconds: 7.2,
    script({ player, bank, at }) {
      const lay = { near: 1, far: 0, delay: 0 };
      const boom = (t, x, z) => at(t, (d) => {
        const dist = Math.hypot(x, z);
        explosionLayers(dist, lay);
        if (lay.near > 0.01) player.emit(bank.get('explosion:frag'), true, x, 0.4, z, lay.near, 1, d + lay.delay, 0, 1, 0, null);
        if (lay.far > 0.01) player.emit(bank.get('explosion:frag_far'), true, x, 0.4, z, lay.far, 1, d + lay.delay, 0, 1, 0, null);
      });
      boom(0.2, 6, -8);
      boom(3.0, 150, -200);
    },
  },
  // far fire: an assault rifle's burst at 160 m, a shotgun at 150 m, the sniper at 230 m
  distant: {
    seconds: 6.6,
    script({ player, at }) {
      for (let i = 0; i < 4; i++) at(0.1 + i * 0.1, (d) => player.shotRemote('kr7', 4, -90, 1.6, -132, d));
      at(2.2, (d) => player.shotRemote('hammer', 5, 120, 1.6, -90, d));
      at(4.0, (d) => player.shotRemote('longbow', 6, 40, 4, -226, d));
    },
  },
  // the harbour (its water and its wind), Drydock's and Railyard's place
  harbour: { seconds: 5, beds: [['bed', 'amb:harbour', 1], ['bed2', 'amb:wind', 0.55]], script() {} },
  // the desert, Sandhaven's
  desert: { seconds: 5, beds: [['bed', 'amb:desert', 1]], script() {} },
  // low health and out of breath: the heartbeat at 12 hp, the breathing of an empty pool, the world muffled
  lowhealth: {
    seconds: 4.4,
    script({ player, graph, bank, at }) {
      const beat = { gain: 0, interval: 1 };
      heartbeat(12, beat);
      const br = { gain: 0, interval: 1 };
      breathing(0.05, br);
      at(0, () => graph.setMuffleHz(muffleHz(healthMuffle(12)), 0.05));
      at(0.1, (d) => player.emit(bank.get('gasp'), false, 0, 0, 0, 0.9, 1, d, 0, 1, 0, null));
      for (let t = 0.2; t < 4.2; t += beat.interval) at(t, (d) => player.emit(bank.get('heartbeat'), false, 0, 0, 0, beat.gain, 1, d, 0, 1, 0, null));
      for (let t = 0.2 + br.interval; t < 4.2; t += br.interval) at(t, (d) => player.emit(bank.get('breath'), false, 0, 0, 0, br.gain, 1, d, 0, 1, 0, null));
    },
  },
};
