// Player-facing copy that is longer than a label: the loading-screen field
// notes and the explanatory lines of the settings panel. Every statement
// matches the rules in shared/ (constants, weapons, equipment).

import { GAME_NAME } from '../../../../shared/constants.js';

/** Rotating tips of the loading screen. */
export const TIPS = Object.freeze([
  'Sprinting lowers your weapon. Allow a beat after you stop before the first shot breaks.',
  'Crouch while sprinting to slide. A slide clears a doorway faster than a sprint and drops your profile.',
  'Hold G to cook a frag grenade. The 3.2 second fuse starts the moment the pin is out, not when you let go.',
  'Three kills without dying calls a Recon Sweep: every enemy shows on your minimap for fifteen seconds.',
  'Gunfire marks you on the enemy minimap for two seconds. Relocate after a long burst.',
  'Health starts to return five seconds after the last hit you took. Break contact and wait it out.',
  'Thin planks, crates and corrugated sheet do not stop rifle rounds. Concrete, brick and sandbags always do.',
  'Turn away from a flashbang to blunt it. Looking straight at one costs you more than four seconds.',
  'Smoke blocks sight lines, not bullets. Use it to cross open ground, not to hide in.',
  'Aiming down sights tightens your spread and slows your stride. Hip fire belongs inside ten metres.',
  'Spawn protection lasts a second and a half and ends the instant you fire.',
  'Drawing your sidearm is faster than any reload. Finish the fight first, then reload behind cover.',
  'The combat knife is silent and kills in one strike. Its reach is two metres.',
  'A killing shot to the head is worth 25 extra points and often saves a magazine.',
  'Assists count. Thirty damage on a target a teammate finishes is worth 50 points.',
  'Press L while you are down or before the round starts to change loadout. It applies on your next spawn.',
  'Ctrl and W together close a browser tab. Use C to crouch whenever you are moving forward.',
  'Fire in short bursts. Recoil climbs with every round and settles when you let the weapon rest.',
  'A drop of more than five metres costs health. Fourteen metres is fatal.',
  'The Longbow has no usable hip fire. Scope in, hold still, and take one shot.',
  'Pump and bolt actions cycle between shots. Stay behind cover while the action is open.',
  'Jumping and moving widen your spread. Plant your feet when the shot has to land.',
]);

/** Settings panel: one explanatory line per setting key. */
export const SETTING_NOTES = Object.freeze({
  sensitivity: 'How far the view turns for a given mouse movement.',
  adsSensitivity: 'Multiplier applied while aiming down sights. Scoped weapons are also slowed by their zoom.',
  invertY: 'Invert vertical look for mouse, touch and gamepad.',
  touchSensitivity: 'How far the view turns for a given touch drag.',
  touchButtonOpacity: 'How visible the in-match touch buttons are.',
  touchButtonSize: 'Scales the mobile touch-control layout.',
  gamepadSensitivity: 'How quickly the view turns with the right stick.',
  adsToggle: 'Hold the aim button to aim, or press once to stay aimed.',
  crouchToggle: 'Hold the crouch key to stay low, or press once to switch stance.',
  leanToggle: 'Hold a lean key to lean round a corner, or press once to stay leaned: the same key again comes back, the other key switches sides.',
  sprintToggle: 'Tap: press once and keep sprinting while you move forward; press again for a tactical sprint. Hold: sprint while the key is down; double-tap and hold for a tactical sprint.',
  enemyHighlight: 'An edge glow on enemies so they stand out against busy or shaded backgrounds.',
  enemyColor: 'The colour of that glow. Yellow or magenta stand out better for red-green colour blindness.',
  bindings: 'Rebind every action to a key, mouse button or the wheel.',
  fov: 'Horizontal field of view at 16:9. Wider shows more and makes distant targets smaller.',
  quality: 'Auto picks a preset for this machine and adjusts resolution to hold the frame rate. Texture and baked-light detail apply at the next map load.',
  showFps: 'Displays frames per second in the corner of the screen during a match.',
  showPing: 'Displays your round trip to the server, in milliseconds, during a match.',
  hudSize: 'How large the match display is drawn. Medium reads at a glance on a laptop and a monitor alike; the crosshair keeps its own size.',
  volMaster: 'Overall level of everything you hear.',
  volEffects: 'Weapons, footsteps, impacts and explosions.',
  volAmbience: 'Wind, water, machinery and room tone.',
  volMusic: 'Menu music and the match start, victory and defeat themes.',
  soundCheck: 'Play the feedback sounds at your current levels.',
  volUi: 'Menu and interface sounds.',
  muted: 'Silences the game. M toggles this at any time.',
  crosshairPreview: 'Your crosshair on a bright and a dark background. Auto changes with the weapon.',
  crosshairStyle: 'Auto uses a different figure for each weapon class.',
  crosshairColor: 'Pick a preset or any colour.',
  crosshairSize: 'Length of each arm.',
  crosshairThickness: 'Width of the lines.',
  crosshairGap: 'Space between the centre and the arms.',
  crosshairDynamic: 'The gap opens with your real bullet spread. Off keeps it fixed.',
  crosshairOutline: 'A dark edge that keeps the crosshair readable on bright scenes.',
  crosshairOutlineOpacity: 'How dark that edge is.',
  crosshairDot: 'Adds a centre dot to any style.',
  crosshairDotSize: 'Size of the centre dot.',
  crosshairOpacity: 'How solid the crosshair is.',
  crosshairHitColor: 'Colour of the marker when your shot lands. Kills stay red.',
  crosshairCode: "Copy your crosshair as a short code, or paste a friend's.",
  scopeSurround: "How dark the world around a sniper scope's lens is.",
});

/**
 * The support link (the menu footer, the profile): an optional donation, said plainly. Every bit of
 * gameplay is free (the owner's ruling of 2026-11-20); a donation gives only the Supporter badge.
 */
export const SUPPORT_LINK = 'Support the game';
export const SUPPORT_NOTE = `optional, gives a cosmetic Supporter badge. Everything in ${GAME_NAME} is free.`;
/** The whole sentence, for a title or a screen reader. */
export const supportLine = () => `${SUPPORT_LINK}: ${SUPPORT_NOTE}`;

export const CALLSIGN_HELP = '2 to 16 letters, digits, spaces or _ - . [ ]';

/** Shown once when the screen runs at 40 Hz (model.refreshCap). */
export const REFRESH_HINT =
  'Your screen is at 40 Hz, which caps the game at 40 fps. Set it to 60 Hz in your display settings.';

/** What the copied invite link reaches (model.inviteTarget). */
export const INVITE_NOTES = Object.freeze({
  anyone: 'Invite link copied. Anyone can use it.',
  network: 'Link copied. It works on your network only.',
  machine: 'Link copied. It only opens on this computer.',
});
