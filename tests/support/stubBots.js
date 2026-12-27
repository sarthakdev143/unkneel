// The bot module stand-in the room suites drive (Tier 5.4 consolidation: was a
// byte-identical local copy in server-access / server-match-flow / server-quick-preround /
// server-quickplay-squad, plus a shorthand twin in server-rooms). BOT_NAMES is exported
// alongside so suites asserting bot names share the one literal. Never mutated by consumers.
export const BOT_NAMES = Array.from({ length: 40 }, (_, i) => `Callsign${i + 1}`);

export const stubBots = {
  BOT_NAMES,
  prepareBots() {},
  createBotBrain: () => ({ think: () => ({ buttons: 0, yaw: 0, pitch: 0, slot: 0 }), onEvent() {}, dispose() {} }),
};
