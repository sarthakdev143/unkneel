// The bots module (CONTRACT 6.5 / 6.6): callsigns, the navigation warm-up and
// the brain factory. The server imports this file once at boot and talks to
// it through these three exports only; a brain sees its match through the
// BotMatchApi object and nothing else.
//
// Layout of the module:
//   nav/      the layered navigation grid built from the CollisionWorld
//             (build.js nodes, links.js moves, coarse.js clusters, vantage.js
//             places worth going to), the time-sliced route planner with its
//             string pulling (planner.js, smooth.js), the route follower
//             (route.js) and the per-map cache and warm-up (cache.js)
//   senses.js sight (view cone + line of sight), awareness, memory, hearing
//   aim.js    the spring-driven, unsteady view
//   gun.js    trigger, sights, magazines, weapon choice
//   fight.js  a tick with an enemy in contact; cover.js, grenade.js
//   roam.js   what to do otherwise; errands.js the mechanics of going
//             somewhere; team.js the shared side board
//   skill.js  what the three difficulties and the eleven weapons change
//   brain.js  the per-tick loop that ties them together
//   dev/      measurement harness and navigation checks (never imported here)

import { Bot } from './brain.js';
import { ensureNav } from './nav/cache.js';

/** Fictional callsigns. */
export const BOT_NAMES = Object.freeze([
  'Marlow', 'Quill', 'Tessa', 'Brandt', 'Okoro', 'Vance', 'Sable', 'Nyx', 'Harrow', 'Lund', 'Pike', 'Renko',
  'Dossier', 'Ashby', 'Kestrel', 'Morrow', 'Juno', 'Calder', 'Wren', 'Stroud', 'Imani', 'Falk', 'Rigby', 'Soto',
  'Thorne', 'Maddox', 'Lyra', 'Bishop', 'Osei', 'Garrick', 'Vesna', 'Holt', 'Corvin', 'Yara', 'Dunmore', 'Petra',
  'Halvard', 'Mirov', 'Castellan', 'Ibarra', 'Tolliver', 'Nakoa', 'Greaves', 'Solveig', 'Ferro', 'Lindqvist', 'Adeyemi', 'Rourke',
]);

const DIFFICULTIES = ['recruit', 'regular', 'veteran'];
/** A brain that keeps throwing is handed back to the server, which benches it. */
const MAX_FAULTS = 5;

/**
 * Start warming up the navigation of the match's map. Returns at once: the
 * grid is built in slices of about a millisecond (nav/cache.js), cached per
 * map, and until it is ready the brains steer by sight alone.
 * @param {import('../../shared/types.js').BotMatchApi} api
 */
export function prepareBots(api) {
  ensureNav(api.world, api.mapDef);
}

/**
 * @param {import('../../shared/types.js').BotMatchApi} api
 * @param {number} playerId
 * @param {'recruit'|'regular'|'veteran'} difficulty
 * @returns {import('../../shared/types.js').BotBrain}
 */
export function createBotBrain(api, playerId, difficulty) {
  const bot = new Bot(api, playerId, DIFFICULTIES.includes(difficulty) ? difficulty : 'regular');
  let faults = 0;
  return {
    /** The bot behind the brain, for the dev harness and tests. */
    bot,
    think(dt) {
      try {
        return bot.think(dt);
      } catch (err) {
        // One bad tick must not turn a bot into a statue for the rest of the match:
        // start its decisions over. A brain that keeps failing is the server's to bench.
        faults++;
        bot.lastError = err;
        if (faults > MAX_FAULTS) throw err;
        bot.recover();
        return bot.out;
      }
    },
    onEvent(ev) {
      try {
        bot.onEvent(ev);
      } catch (err) {
        faults++;
        bot.lastError = err;
        if (faults > MAX_FAULTS) throw err;
      }
    },
    dispose() {
      bot.dispose();
    },
    get faults() {
      return faults;
    },
  };
}
