// Weapon, equipment and melee definitions: STATS ONLY, no visuals.
// Every number the sim, the viewmodel, audio and the UI need lives here so
// the four never disagree. Angles are radians (authored in degrees via D).
// All names are fictional.

/** @typedef {import('./types.js').WeaponDef} WeaponDef */
/** @typedef {import('./types.js').EquipmentDef} EquipmentDef */
/** @typedef {import('./types.js').MeleeDef} MeleeDef */

const D = Math.PI / 180;

/**
 * Shared defaults; each weapon overrides what differs.
 * @type {Partial<WeaponDef>}
 */
const BASE = {
  pellets: 1,
  pelletSpread: 0,
  limbMult: 0.9,
  headMult: 1.5,
  crouchSpreadMult: 0.8,
  reloadType: 'mag',
  reloadStartTime: 0,
  shellTime: 0,
  shellAmmoAt: 0,
  reloadEndTime: 0,
  reloadEndEmptyTime: 0,
  cycleTime: 0,
  cycleDelay: 0,
  zoomSteps: [],
  scopeOverlay: false,
  ejectOn: 'fire',
};

/** @type {Array<Partial<WeaponDef>>} */
const RAW = [
  {
    id: 'kr7',
    name: 'KR-7',
    class: 'ar',
    classLabel: 'ASSAULT RIFLE',
    slotType: 'primary',
    desc: 'Controllable all-rounder. Reliable at every range a fight usually happens.',
    caliber: '5.56 mm',
    fireMode: 'auto',
    magSize: 30,
    reserve: 120,
    rpm: 720,
    dmgNear: 30,
    dmgFar: 22,
    rangeNear: 25,
    rangeFar: 60,
    maxRange: 300,
    penPower: 1.0,
    adsTime: 0.24,
    adsZoom: 1.25,
    adsMoveMult: 0.8,
    optic: 'reddot',
    mobility: 1.0,
    sprintOutTime: 0.2,
    drawTime: 0.36,
    holsterTime: 0.18,
    reloadTime: 2.1,
    reloadAmmoAt: 1.45,
    reloadEmptyTime: 2.6,
    reloadEmptyAmmoAt: 1.5,
    hipSpread: 2.6 * D,
    adsSpread: 0.1 * D,
    moveSpread: 1.6 * D,
    adsMoveSpread: 0.15 * D,
    airSpread: 3.0 * D,
    bloomPerShot: 0.22 * D,
    bloomMax: 1.6 * D,
    bloomDecay: 6 * D,
    adsBloomMult: 0.35,
    recoil: {
      vertical: 0.42 * D,
      horizontal: 0.16 * D,
      climb: [1.5, 1.25, 1.1, 1.0, 0.95, 0.9],
      pattern: [0.1, 0.35, 0.5, 0.3, -0.1, -0.45, -0.6, -0.3, 0.15, 0.5, 0.4, -0.2],
      adsMult: 0.75,
      crouchMult: 0.85,
      recovery: 9 * D,
      resetTime: 0.28,
      punch: 0.35 * D,
    },
    tracerEvery: 3,
    shell: 'rifle',
    soundClass: 'ar',
    loudness: 70,
    holdPose: 'rifle',
    reloadStyle: 'mag_rifle',
    action: 'bolt',
    parts: ['mag', 'bolt', 'trigger'],
    length: 0.86,
    weight: 3.4,
    ui: { damage: 55, range: 62, fireRate: 72, mobility: 68, control: 74 },
  },
  {
    id: 'warden',
    name: 'Warden-H',
    class: 'br',
    classLabel: 'BATTLE RIFLE',
    slotType: 'primary',
    desc: 'Heavy semi-automatic with a 3x optic. Two to three well placed rounds end a fight.',
    caliber: '7.62 mm',
    fireMode: 'semi',
    magSize: 20,
    reserve: 80,
    rpm: 380,
    dmgNear: 55,
    dmgFar: 44,
    rangeNear: 35,
    rangeFar: 80,
    maxRange: 400,
    headMult: 2.0,
    penPower: 1.5,
    adsTime: 0.3,
    adsZoom: 3.0,
    adsMoveMult: 0.7,
    optic: 'scope3x',
    mobility: 0.96,
    sprintOutTime: 0.24,
    drawTime: 0.4,
    holsterTime: 0.2,
    reloadTime: 2.4,
    reloadAmmoAt: 1.65,
    reloadEmptyTime: 2.9,
    reloadEmptyAmmoAt: 1.7,
    hipSpread: 3.2 * D,
    adsSpread: 0.04 * D,
    moveSpread: 2.0 * D,
    adsMoveSpread: 0.25 * D,
    airSpread: 4.0 * D,
    bloomPerShot: 0.6 * D,
    bloomMax: 1.8 * D,
    bloomDecay: 5 * D,
    adsBloomMult: 0.3,
    recoil: {
      vertical: 1.15 * D,
      horizontal: 0.3 * D,
      climb: [1.0, 1.05, 1.1],
      pattern: [0.3, -0.4, 0.5, -0.2, 0.1, -0.5],
      adsMult: 0.8,
      crouchMult: 0.85,
      recovery: 10 * D,
      resetTime: 0.45,
      punch: 0.7 * D,
    },
    tracerEvery: 2,
    shell: 'rifle',
    soundClass: 'br',
    loudness: 80,
    holdPose: 'rifle',
    reloadStyle: 'mag_rifle',
    action: 'bolt',
    parts: ['mag', 'bolt', 'trigger'],
    length: 1.02,
    weight: 4.3,
    ui: { damage: 78, range: 80, fireRate: 42, mobility: 58, control: 56 },
  },
  {
    id: 'vesper',
    name: 'Vesper-9',
    class: 'smg',
    classLabel: 'SUBMACHINE GUN',
    slotType: 'primary',
    desc: 'Fast handling and a savage rate of fire. Owns rooms and stairwells, fades in the open.',
    caliber: '9 mm',
    fireMode: 'auto',
    magSize: 32,
    reserve: 160,
    rpm: 920,
    dmgNear: 24,
    dmgFar: 14,
    rangeNear: 10,
    rangeFar: 28,
    maxRange: 200,
    penPower: 0.6,
    adsTime: 0.17,
    adsZoom: 1.15,
    adsMoveMult: 0.9,
    optic: 'holo',
    mobility: 1.06,
    sprintOutTime: 0.14,
    drawTime: 0.3,
    holsterTime: 0.15,
    reloadTime: 1.9,
    reloadAmmoAt: 1.3,
    reloadEmptyTime: 2.35,
    reloadEmptyAmmoAt: 1.35,
    hipSpread: 2.2 * D,
    adsSpread: 0.22 * D,
    moveSpread: 1.0 * D,
    adsMoveSpread: 0.12 * D,
    airSpread: 2.5 * D,
    bloomPerShot: 0.2 * D,
    bloomMax: 1.8 * D,
    bloomDecay: 7 * D,
    adsBloomMult: 0.5,
    recoil: {
      vertical: 0.36 * D,
      horizontal: 0.22 * D,
      climb: [1.4, 1.2, 1.05, 1.0, 0.95],
      pattern: [-0.2, 0.3, 0.55, 0.2, -0.35, -0.6, -0.15, 0.4, 0.6, -0.1, -0.5, 0.25],
      adsMult: 0.8,
      crouchMult: 0.85,
      recovery: 10 * D,
      resetTime: 0.25,
      punch: 0.28 * D,
    },
    tracerEvery: 3,
    shell: 'pistol',
    soundClass: 'smg',
    loudness: 55,
    holdPose: 'smg',
    reloadStyle: 'mag_smg',
    action: 'bolt',
    parts: ['mag', 'bolt', 'trigger'],
    length: 0.62,
    weight: 2.7,
    ui: { damage: 42, range: 34, fireRate: 92, mobility: 86, control: 66 },
  },
  {
    id: 'hammer',
    name: 'Hammer-12',
    class: 'shotgun',
    classLabel: 'SHOTGUN',
    slotType: 'primary',
    desc: 'Pump-action 12 gauge. Eight pellets a shell: decisive inside eight metres.',
    caliber: '12 gauge',
    fireMode: 'pump',
    magSize: 6,
    reserve: 30,
    rpm: 70,
    pellets: 8,
    pelletSpread: 3.4 * D,
    dmgNear: 17,
    dmgFar: 5,
    rangeNear: 7,
    rangeFar: 22,
    maxRange: 60,
    penPower: 0.4,
    adsTime: 0.26,
    adsZoom: 1.1,
    adsMoveMult: 0.8,
    optic: 'bead',
    mobility: 0.98,
    sprintOutTime: 0.22,
    drawTime: 0.36,
    holsterTime: 0.18,
    reloadType: 'shell',
    reloadTime: 0,
    reloadAmmoAt: 0,
    reloadEmptyTime: 0,
    reloadEmptyAmmoAt: 0,
    reloadStartTime: 0.45,
    shellTime: 0.55,
    shellAmmoAt: 0.35,
    reloadEndTime: 0.4,
    reloadEndEmptyTime: 0.85,
    cycleTime: 0.62,
    cycleDelay: 0.12,
    hipSpread: 1.2 * D,
    adsSpread: 0.6 * D,
    moveSpread: 0.8 * D,
    adsMoveSpread: 0.2 * D,
    airSpread: 2.0 * D,
    bloomPerShot: 0,
    bloomMax: 0,
    bloomDecay: 6 * D,
    adsBloomMult: 1,
    recoil: {
      vertical: 3.4 * D,
      horizontal: 0.8 * D,
      climb: [1.0],
      pattern: [0.3, -0.3, 0.5, -0.5],
      adsMult: 0.9,
      crouchMult: 0.9,
      recovery: 14 * D,
      resetTime: 0.9,
      punch: 1.6 * D,
    },
    tracerEvery: 0,
    shell: 'shotgun',
    ejectOn: 'cycle',
    soundClass: 'shotgun',
    loudness: 75,
    holdPose: 'shotgun',
    reloadStyle: 'shell',
    action: 'pump',
    parts: ['pump', 'trigger'],
    length: 0.98,
    weight: 3.5,
    ui: { damage: 92, range: 18, fireRate: 20, mobility: 64, control: 40 },
  },
  {
    id: 'longbow',
    name: 'Longbow .338',
    class: 'sniper',
    classLabel: 'SNIPER RIFLE',
    slotType: 'primary',
    desc: 'Bolt-action precision rifle with an 8x scope. One round, chest or higher.',
    caliber: '.338',
    fireMode: 'bolt',
    magSize: 5,
    reserve: 25,
    rpm: 45,
    dmgNear: 110,
    dmgFar: 95,
    rangeNear: 60,
    rangeFar: 120,
    maxRange: 600,
    headMult: 2.0,
    limbMult: 0.8,
    penPower: 2.2,
    adsTime: 0.4,
    adsZoom: 8.0,
    zoomSteps: [4, 6, 8, 10],
    adsMoveMult: 0.45,
    optic: 'scope8x',
    scopeOverlay: true,
    mobility: 0.92,
    sprintOutTime: 0.3,
    drawTime: 0.46,
    holsterTime: 0.23,
    reloadTime: 2.9,
    reloadAmmoAt: 2.0,
    reloadEmptyTime: 3.5,
    reloadEmptyAmmoAt: 2.05,
    cycleTime: 1.1,
    cycleDelay: 0.22,
    hipSpread: 5.0 * D,
    adsSpread: 0,
    moveSpread: 3.0 * D,
    adsMoveSpread: 0.6 * D,
    airSpread: 6.0 * D,
    bloomPerShot: 0,
    bloomMax: 0,
    bloomDecay: 6 * D,
    adsBloomMult: 1,
    recoil: {
      vertical: 4.2 * D,
      horizontal: 0.5 * D,
      climb: [1.0],
      pattern: [0.4, -0.4],
      adsMult: 0.85,
      crouchMult: 0.85,
      recovery: 12 * D,
      resetTime: 1.4,
      punch: 2.2 * D,
    },
    tracerEvery: 1,
    shell: 'rifle',
    ejectOn: 'cycle',
    soundClass: 'sniper',
    loudness: 110,
    holdPose: 'sniper',
    reloadStyle: 'mag_bolt',
    action: 'bolt_manual',
    parts: ['mag', 'bolt', 'trigger'],
    length: 1.22,
    weight: 6.1,
    ui: { damage: 100, range: 100, fireRate: 12, mobility: 44, control: 30 },
  },
  {
    id: 'bulwark',
    name: 'Bulwark',
    class: 'lmg',
    classLabel: 'LIGHT MACHINE GUN',
    slotType: 'primary',
    desc: 'Seventy-five rounds of sustained fire. Slow to raise, slower to reload, hard to argue with.',
    caliber: '7.62 mm',
    fireMode: 'auto',
    magSize: 75,
    reserve: 150,
    rpm: 640,
    dmgNear: 32,
    dmgFar: 26,
    rangeNear: 30,
    rangeFar: 70,
    maxRange: 350,
    penPower: 1.3,
    adsTime: 0.42,
    adsZoom: 1.35,
    adsMoveMult: 0.55,
    optic: 'holo',
    mobility: 0.86,
    sprintOutTime: 0.34,
    drawTime: 0.54,
    holsterTime: 0.26,
    reloadTime: 4.6,
    reloadAmmoAt: 3.4,
    reloadEmptyTime: 5.4,
    reloadEmptyAmmoAt: 3.5,
    hipSpread: 3.6 * D,
    adsSpread: 0.14 * D,
    moveSpread: 2.4 * D,
    adsMoveSpread: 0.3 * D,
    airSpread: 5.0 * D,
    bloomPerShot: 0.18 * D,
    bloomMax: 1.5 * D,
    bloomDecay: 4 * D,
    adsBloomMult: 0.4,
    recoil: {
      vertical: 0.46 * D,
      horizontal: 0.22 * D,
      climb: [1.6, 1.3, 1.1, 1.0, 0.9, 0.8, 0.75],
      pattern: [0.2, 0.5, 0.3, -0.2, -0.5, -0.4, 0.1, 0.45, 0.2, -0.35, -0.55, 0.0, 0.4, -0.15],
      adsMult: 0.65,
      crouchMult: 0.7,
      recovery: 7 * D,
      resetTime: 0.32,
      punch: 0.42 * D,
    },
    tracerEvery: 1,
    shell: 'rifle',
    soundClass: 'lmg',
    loudness: 80,
    holdPose: 'lmg',
    reloadStyle: 'belt_box',
    action: 'bolt',
    parts: ['mag', 'bolt', 'trigger'],
    length: 1.1,
    weight: 8.2,
    ui: { damage: 62, range: 70, fireRate: 64, mobility: 30, control: 60 },
  },
  {
    id: 'p9',
    name: 'P9',
    class: 'pistol',
    classLabel: 'PISTOL',
    slotType: 'secondary',
    desc: 'Fifteen-round service pistol. Faster to draw than any reload.',
    caliber: '9 mm',
    fireMode: 'semi',
    magSize: 15,
    reserve: 60,
    rpm: 420,
    dmgNear: 34,
    dmgFar: 20,
    rangeNear: 12,
    rangeFar: 35,
    maxRange: 150,
    penPower: 0.5,
    adsTime: 0.14,
    adsZoom: 1.1,
    adsMoveMult: 0.95,
    optic: 'irons',
    mobility: 1.08,
    sprintOutTime: 0.1,
    drawTime: 0.22,
    holsterTime: 0.13,
    reloadTime: 1.5,
    reloadAmmoAt: 1.0,
    reloadEmptyTime: 1.85,
    reloadEmptyAmmoAt: 1.05,
    hipSpread: 1.8 * D,
    adsSpread: 0.25 * D,
    moveSpread: 0.8 * D,
    adsMoveSpread: 0.12 * D,
    airSpread: 2.0 * D,
    bloomPerShot: 0.45 * D,
    bloomMax: 1.6 * D,
    bloomDecay: 6 * D,
    adsBloomMult: 0.45,
    recoil: {
      vertical: 0.95 * D,
      horizontal: 0.25 * D,
      climb: [1.0, 1.05, 1.1],
      pattern: [0.2, -0.3, 0.4, -0.2],
      adsMult: 0.85,
      crouchMult: 0.9,
      recovery: 12 * D,
      resetTime: 0.35,
      punch: 0.6 * D,
    },
    tracerEvery: 3,
    shell: 'pistol',
    soundClass: 'pistol',
    loudness: 50,
    holdPose: 'pistol',
    reloadStyle: 'mag_pistol',
    action: 'slide',
    parts: ['mag', 'slide', 'trigger'],
    length: 0.2,
    weight: 0.9,
    ui: { damage: 46, range: 30, fireRate: 46, mobility: 94, control: 72 },
  },
  {
    id: 'judge',
    name: 'Judge .44',
    class: 'revolver',
    classLabel: 'REVOLVER',
    slotType: 'secondary',
    desc: 'Six heavy rounds. Hits like a rifle, kicks like one too.',
    caliber: '.44',
    fireMode: 'semi',
    magSize: 6,
    reserve: 36,
    rpm: 180,
    dmgNear: 70,
    dmgFar: 45,
    rangeNear: 15,
    rangeFar: 40,
    maxRange: 200,
    penPower: 0.9,
    adsTime: 0.18,
    adsZoom: 1.15,
    adsMoveMult: 0.9,
    optic: 'irons',
    mobility: 1.06,
    sprintOutTime: 0.12,
    drawTime: 0.25,
    holsterTime: 0.14,
    reloadTime: 2.6,
    reloadAmmoAt: 1.9,
    reloadEmptyTime: 2.6,
    reloadEmptyAmmoAt: 1.9,
    hipSpread: 2.2 * D,
    adsSpread: 0.12 * D,
    moveSpread: 1.0 * D,
    adsMoveSpread: 0.15 * D,
    airSpread: 2.5 * D,
    bloomPerShot: 0.9 * D,
    bloomMax: 1.8 * D,
    bloomDecay: 4 * D,
    adsBloomMult: 0.4,
    recoil: {
      vertical: 2.6 * D,
      horizontal: 0.5 * D,
      climb: [1.0],
      pattern: [0.3, -0.4, 0.2, -0.3],
      adsMult: 0.9,
      crouchMult: 0.9,
      recovery: 12 * D,
      resetTime: 0.6,
      punch: 1.4 * D,
    },
    tracerEvery: 2,
    shell: 'none',
    ejectOn: 'none',
    soundClass: 'revolver',
    loudness: 65,
    holdPose: 'pistol',
    reloadStyle: 'cylinder',
    action: 'cylinder',
    parts: ['cylinder', 'hammer', 'trigger'],
    length: 0.27,
    weight: 1.3,
    ui: { damage: 80, range: 40, fireRate: 26, mobility: 90, control: 38 },
  },

  {
    id: 'meridian',
    name: 'Meridian .300',
    class: 'dmr',
    classLabel: 'MARKSMAN RIFLE',
    slotType: 'primary',
    desc: 'Semi-automatic marksman rifle with a 4x scope. One round to the head at any range.',
    caliber: '.300 Magnum',
    fireMode: 'semi',
    magSize: 10,
    reserve: 40,
    rpm: 240,
    dmgNear: 62,
    dmgFar: 46,
    rangeNear: 50,
    rangeFar: 140,
    maxRange: 550,
    headMult: 2.0,
    limbMult: 0.85,
    penPower: 1.8,
    adsTime: 0.32,
    adsZoom: 4.0,
    adsMoveMult: 0.5,
    optic: 'scope4x',
    scopeOverlay: false,
    mobility: 0.94,
    sprintOutTime: 0.28,
    drawTime: 0.44,
    holsterTime: 0.22,
    reloadTime: 2.6,
    reloadAmmoAt: 1.8,
    reloadEmptyTime: 3.2,
    reloadEmptyAmmoAt: 1.9,
    hipSpread: 4.2 * D,
    adsSpread: 0.02 * D,
    moveSpread: 2.6 * D,
    adsMoveSpread: 0.4 * D,
    airSpread: 5.0 * D,
    bloomPerShot: 0.9 * D,
    bloomMax: 2.4 * D,
    bloomDecay: 4 * D,
    adsBloomMult: 0.25,
    recoil: {
      vertical: 2.1 * D,
      horizontal: 0.32 * D,
      climb: [1.0, 1.1, 1.2],
      pattern: [0.35, -0.45, 0.55, -0.25],
      adsMult: 0.85,
      crouchMult: 0.85,
      recovery: 9 * D,
      resetTime: 0.5,
      punch: 1.1 * D,
    },
    tracerEvery: 1,
    shell: 'rifle',
    soundClass: 'dmr',
    loudness: 95,
    holdPose: 'rifle',
    reloadStyle: 'mag_rifle',
    action: 'bolt',
    parts: ['mag', 'bolt', 'trigger'],
    length: 1.1,
    weight: 5.2,
    ui: { damage: 92, range: 92, fireRate: 28, mobility: 50, control: 42 },
  },

  {
    // The Cinder-12: the game's tenth gun and the Hammer-12's answer to it, a semi-automatic
    // 12 gauge. The pump trades one blast for one shot; this one trades the blast's weight for
    // the next shell: the same eight pellets and nearly the same punch at close range, six
    // shells in the tube and the trigger to pull again as soon as the action has run its
    // short cycle. It is slower to raise and heavier to hold than the pump, and it falls off
    // with range the same way: it is a room gun that keeps shooting, not a rifle.
    id: 'cinder',
    name: 'Cinder-12',
    class: 'shotgun',
    classLabel: 'SHOTGUN',
    slotType: 'primary',
    desc: 'Semi-automatic 12 gauge. One shell a pull, eight pellets a blast, the next one right behind it.',
    caliber: '12 gauge',
    fireMode: 'semi',
    magSize: 6,
    reserve: 36,
    rpm: 180,
    pellets: 8,
    pelletSpread: 3.0 * D,
    dmgNear: 16,
    dmgFar: 4,
    rangeNear: 8,
    rangeFar: 24,
    maxRange: 65,
    penPower: 0.45,
    adsTime: 0.24,
    adsZoom: 1.1,
    adsMoveMult: 0.8,
    optic: 'bead',
    mobility: 0.98,
    sprintOutTime: 0.22,
    drawTime: 0.38,
    holsterTime: 0.19,
    reloadType: 'shell',
    reloadTime: 0,
    reloadAmmoAt: 0,
    reloadEmptyTime: 0,
    reloadEmptyAmmoAt: 0,
    reloadStartTime: 0.35,
    shellTime: 0.5,
    shellAmmoAt: 0.32,
    reloadEndTime: 0.3,
    reloadEndEmptyTime: 0.6,
    hipSpread: 1.0 * D,
    adsSpread: 0.45 * D,
    moveSpread: 0.7 * D,
    adsMoveSpread: 0.15 * D,
    airSpread: 1.8 * D,
    bloomPerShot: 0,
    bloomMax: 0,
    bloomDecay: 6 * D,
    adsBloomMult: 1,
    recoil: {
      vertical: 2.9 * D,
      horizontal: 0.7 * D,
      climb: [1.0],
      pattern: [0.25, -0.25, 0.4, -0.4],
      adsMult: 0.85,
      crouchMult: 0.9,
      recovery: 13 * D,
      resetTime: 0.75,
      punch: 1.5 * D,
    },
    tracerEvery: 0,
    shell: 'shotgun',
    // The hull leaves as the action runs, not when it has finished: a semi-automatic throws
    // its empty as the bolt goes back, the pump holds it until the fore-end is back.
    ejectOn: 'fire',
    soundClass: 'shotgun',
    loudness: 78,
    holdPose: 'shotgun',
    reloadStyle: 'shell',
    // Its action cycles itself after every shot (the bolt goes back and comes forward on its
    // own), so it is the bolt, not the pump: a semi-automatic's action is worked by the gun.
    action: 'bolt',
    parts: ['bolt', 'trigger'],
    length: 0.98,
    weight: 3.7,
    ui: { damage: 90, range: 20, fireRate: 26, mobility: 64, control: 44 },
  },
];

const FIRE_MODE_LABEL = { auto: 'AUTO', semi: 'SEMI', bolt: 'BOLT', pump: 'PUMP' };

/** Anchor nodes every weapon model exposes (CONTRACT 2.4). */
export const WEAPON_ANCHORS = Object.freeze(['muzzle', 'ejection', 'sight', 'gripR', 'gripL']);
/**
 * Extra anchors of weapons that are loaded by hand: `port` = the shotgun's
 * loading gate (local -Z = the direction a shell is pushed in), `load` = the
 * revolver's chamber mouth with the cylinder swung out (local -Z = into the
 * chambers).
 */
const EXTRA_ANCHORS = { hammer: ['port'], cinder: ['port'], judge: ['load'] };

function deepFreeze(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
}

/** @type {ReadonlyArray<WeaponDef>} in wire-index order */
export const WEAPON_LIST = Object.freeze(
  RAW.map((raw, index) =>
    deepFreeze({
      ...BASE,
      ...raw,
      index,
      fireInterval: 60 / raw.rpm,
      fireModeLabel: FIRE_MODE_LABEL[raw.fireMode],
      anchors: [...WEAPON_ANCHORS, ...(EXTRA_ANCHORS[raw.id] || [])],
    }),
  ),
);
export const WEAPON_IDS = Object.freeze(WEAPON_LIST.map((w) => w.id));
/** @type {Readonly<Record<string, WeaponDef>>} */
export const WEAPONS = Object.freeze(Object.fromEntries(WEAPON_LIST.map((w) => [w.id, w])));
export const PRIMARY_IDS = Object.freeze(WEAPON_LIST.filter((w) => w.slotType === 'primary').map((w) => w.id));
export const SECONDARY_IDS = Object.freeze(WEAPON_LIST.filter((w) => w.slotType === 'secondary').map((w) => w.id));

/** @param {string} id @returns {WeaponDef|null} */
export function getWeapon(id) {
  return WEAPONS[id] || null;
}
/** @param {number} index @returns {WeaponDef|null} */
export function getWeaponByIndex(index) {
  return WEAPON_LIST[index] || null;
}
/** @param {string} id @returns {number} wire index or -1 */
export function weaponIndex(id) {
  const w = WEAPONS[id];
  return w ? w.index : -1;
}

// ------------------------------------------------------------ equipment ---
/** @type {ReadonlyArray<EquipmentDef>} in wire-index order */
export const EQUIPMENT_LIST = deepFreeze([
  {
    id: 'frag',
    index: 0,
    name: 'Frag Grenade',
    slot: 'lethal',
    desc: 'Hold to cook, release to throw. 3.2 second fuse.',
    count: 1,
    cookable: true,
    fuse: 3.2,
    radius: 6.5,
    innerRadius: 1.5,
    maxDamage: 160,
    minDamage: 12,
    throwSpeed: 18,
    throwLoft: 0.14,
    inheritVelocity: 0.6,
    gravity: 16,
    restitution: 0.38,
    rollFriction: 2.5,
    duration: 0,
    growTime: 0,
    fadeTime: 0,
    fullRadius: 0,
    maxDuration: 0,
    minDuration: 0,
    behindMult: 0,
    loudness: 120,
  },
  {
    id: 'flash',
    index: 1,
    name: 'Flashbang',
    slot: 'tactical',
    desc: 'Blinds and deafens anyone looking at it. Turn away to soften the hit.',
    count: 2,
    cookable: false,
    fuse: 1.6,
    radius: 16,
    innerRadius: 0,
    maxDamage: 0,
    minDamage: 0,
    throwSpeed: 19,
    throwLoft: 0.14,
    inheritVelocity: 0.6,
    gravity: 16,
    restitution: 0.42,
    rollFriction: 2.5,
    duration: 0,
    growTime: 0,
    fadeTime: 0,
    fullRadius: 5,
    maxDuration: 4.2,
    minDuration: 0.6,
    behindMult: 0.3,
    loudness: 90,
  },
  {
    id: 'smoke',
    index: 2,
    name: 'Smoke Grenade',
    slot: 'tactical',
    desc: 'A dense five metre cloud for fourteen seconds. Blocks sight lines, not bullets.',
    count: 2,
    cookable: false,
    fuse: 1.6,
    radius: 5,
    innerRadius: 0,
    maxDamage: 0,
    minDamage: 0,
    throwSpeed: 17,
    throwLoft: 0.14,
    inheritVelocity: 0.6,
    gravity: 16,
    restitution: 0.3,
    rollFriction: 3.5,
    duration: 14,
    growTime: 1.6,
    fadeTime: 2.5,
    fullRadius: 0,
    maxDuration: 0,
    minDuration: 0,
    behindMult: 0,
    loudness: 30,
  },
]);
export const EQUIPMENT_IDS = Object.freeze(EQUIPMENT_LIST.map((e) => e.id));
/** @type {Readonly<Record<string, EquipmentDef>>} */
export const EQUIPMENT = Object.freeze(Object.fromEntries(EQUIPMENT_LIST.map((e) => [e.id, e])));
export const LETHAL_ID = 'frag';
export const TACTICAL_IDS = Object.freeze(['flash', 'smoke']);

/** @param {string} id @returns {EquipmentDef|null} */
export function getEquipment(id) {
  return EQUIPMENT[id] || null;
}
/** @param {number} index @returns {EquipmentDef|null} */
export function getEquipmentByIndex(index) {
  return EQUIPMENT_LIST[index] || null;
}
/** @param {string} id @returns {number} wire index or -1 */
export function equipmentIndex(id) {
  const e = EQUIPMENT[id];
  return e ? e.index : -1;
}

// ---------------------------------------------------------------- melee ---
/**
 * The knife: the quick melee (V, from any weapon; the top-level numbers) and
 * weapon 3 (PlayerState.slot KNIFE_SLOT), whose fire is `slash` (repeated
 * while held) and whose ADS button is `stab`. The stab is tuned against V
 * (ruling R9): as lethal, slower to land and narrower, but the longer reach.
 * @type {MeleeDef}
 */
export const MELEE = deepFreeze({
  id: 'knife',
  name: 'Combat Knife',
  desc: 'Silent, instant, and only two metres long.',
  reach: 2.0,
  halfAngle: 28 * D,
  damage: 150,
  cooldown: 0.9,
  swingTime: 0.55,
  strikeDelay: 0.14,
  loudness: 6,
  // As weapon 3. The holster is half the draw, as on the rifles, the SMG, the shotgun and the
  // marksman rifle (the bulwark holsters a little faster than half, the sidearms a little slower).
  drawTime: 0.3,
  holsterTime: 0.15,
  speedMult: 1.08,
  // Any knife hit from behind kills (ballistics.js isBackstab / meleeDamage): the way from the
  // attacker to the victim is within 60 degrees of the victim's own facing (cos 60 = 0.5), with the
  // two at least backstabMinDist apart (overlapping bodies have no back to come from).
  backstabCos: 0.5,
  backstabMinDist: 0.2,
  // Every cone is widened toward the body by atan(r / d) (ballistics.js meleeTarget: r the torso's
  // radius, over the head the head's), so a crosshair on a shoulder at point-blank range lands;
  // never past this.
  coneMax: 60 * D,
  // The slash reads at 30-40 fps (2026-11-24; this game's weak laptops render 30-40 frames a second):
  // its strike 0.2 s after the press (6 frames at 30 fps, 8 at 40) after a visible cock-back, the cut
  // spread over 5 frames at 30, a follow-through over the rest of its 0.48 s; held FIRE repeats every
  // 0.6 s (a deliberate rhythm; it was 0.10 / 0.38 / 0.5: the cut fell between two frames at 30 fps).
  slash: { damage: 55, reach: 2.0, halfAngle: 32 * D, cooldown: 0.6, swingTime: 0.48, strikeDelay: 0.2 },
  // swingTime leaves the follow-through, contact to the hold, 0.44 s: the 0.43 s it had at the
  // starting values (0.32 / 0.75), so the pull-back and settle read as before; only the wind-up is shorter.
  stab: { damage: 150, reach: 2.4, halfAngle: 20 * D, cooldown: 0.95, swingTime: 0.68, strikeDelay: 0.24 },
});

/** The quick melee's parameters in the shape of MELEE.slash / MELEE.stab. */
const MELEE_QUICK = Object.freeze({
  damage: MELEE.damage,
  reach: MELEE.reach,
  halfAngle: MELEE.halfAngle,
  cooldown: MELEE.cooldown,
  swingTime: MELEE.swingTime,
  strikeDelay: MELEE.strikeDelay,
});
/** Indexed by MELEE_KIND (QUICK 0, SLASH 1, STAB 2). */
const MELEE_BY_KIND = Object.freeze([MELEE_QUICK, MELEE.slash, MELEE.stab]);

/**
 * Parameters of one melee attack kind (PlayerState.meleeKind, MELEE_KIND.*).
 * Returns the frozen definitions themselves (no allocation); anything that is
 * not a known kind reads as the quick melee.
 * @param {number} kind
 * @returns {import('./types.js').MeleeAttackDef}
 */
export function meleeParams(kind) {
  return MELEE_BY_KIND[kind] || MELEE_QUICK;
}

/**
 * The public `weapon` index (snapshot `players`, PublicPlayerState.weapon) of
 * a held knife: one past the guns, so it is never a gun's index and never -1.
 */
export const KNIFE_WIRE_INDEX = WEAPON_IDS.length;
/** @param {string} id what is in the hands (a WeaponId or 'knife') @returns {number} its public wire index, -1 if unknown */
export function heldWeaponWireIndex(id) {
  return id === MELEE.id ? KNIFE_WIRE_INDEX : weaponIndex(id);
}
/** @param {number} index a public wire index @returns {string} the WeaponId or 'knife' it names; the first gun for anything else */
export function heldWeaponFromWire(index) {
  return index === KNIFE_WIRE_INDEX ? MELEE.id : WEAPON_IDS[index] || WEAPON_IDS[0];
}

// --------------------------------------------------------- kill causes ----
/**
 * Everything that can appear as the `cause` of a hit or kill, in wire-index
 * order: the ten weapons, then knife, frag, fall, world (kill plane), prop (a prop that went up).
 */
export const CAUSE_IDS = Object.freeze([...WEAPON_IDS, 'knife', 'frag', 'fall', 'world', 'prop']);
const CAUSE_NAMES = { knife: MELEE.name, frag: 'Frag Grenade', fall: 'Fall', world: 'Out of Bounds', prop: 'Explosion' };

/** @param {string} id @returns {number} wire index or -1 */
export function causeIndex(id) {
  return CAUSE_IDS.indexOf(id);
}
/** @param {string} id @returns {string} display name for killfeed / death card */
export function causeName(id) {
  return WEAPONS[id]?.name || CAUSE_NAMES[id] || 'Unknown';
}
