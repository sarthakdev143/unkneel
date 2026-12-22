// Player-facing copy that is longer than a label: the loading-screen field
// notes and the explanatory lines of the settings panel. Every statement
// matches the rules in shared/ (constants, weapons, equipment). A tip never says
// "points" (a match counts kills, rounds won or points held; the bonuses are the
// scoreboard's score) and never speaks of rounds (a tip is about the fight).

import { GAME_NAME } from '../../../../shared/constants.js';
import { PING_HIGH, PING_SHOW_MS } from '../hud/netstat.js';

/** One short tip on the loading screen, in a player's first matches (at most 80 characters each). */
export const TIPS = Object.freeze([
  'Crouch while sprinting to slide through a doorway and under fire.',
  'Lean out from cover without stepping into the open.',
  'Change loadout while dead, before the match, or just after you spawn.',
  'Frag: tap to ready, hold to aim, release to throw. Crouch cooks. 3.2 s fuse.',
  'A headshot kill adds 25 to your score on the scoreboard, not to the kill count.',
  'Assists count: 30 damage on a kill someone else finishes adds 50 to your score.',
  'Aim down sights for distance. Hip fire belongs inside ten metres.',
  'Health comes back five seconds after the last hit. Break contact and wait.',
  'Fire in short bursts. Recoil climbs with every round you hold.',
  'Out of ammo mid-fight? Switching to your sidearm beats a reload.',
  'Hold the scoreboard control to see the scoreboard.',
  'Smoke blocks sight lines, not bullets. Use it to cross open ground.',
]);

/**
 * Settings (v3): the one explanation line under the selected row, one line each (about 64
 * characters; tests/uishell-settings-v3). Hold or toggle shows on the Controls page.
 */
export const SETTING_NOTES = Object.freeze({
  sensitivity: 'How far the view turns for a given mouse movement.',
  adsSensitivity: 'A multiplier while aiming down sights. Scopes slow it further.',
  invertY: 'Invert vertical look for mouse, touch and gamepad.',
  aimFeel: 'Steady (default): a calmer scope and recoil. Hits are the same.',
  touchSensitivity: 'How far the view turns for a given touch drag.',
  touchButtonOpacity: 'How visible the in-match touch buttons are.',
  touchButtonSize: 'Scales the mobile touch-control layout.',
  gamepadSensitivity: 'How quickly the view turns with the right stick.',
  gamepadDeadzoneMove: 'How far the left stick moves before your soldier does.',
  gamepadDeadzoneLook: 'How far the right stick moves before the view turns.',
  adsToggle: 'Hold the aim button to aim, or press once to stay aimed.',
  crouchToggle: 'Hold the crouch key to stay low, or press once to switch stance.',
  leanToggle: 'Hold a lean key to lean, or press once to stay leaned.',
  sprintToggle: 'Hold the sprint key to sprint, or press once to keep sprinting.',
  enemyHighlight: 'An edge glow so enemies stand out on busy backgrounds.',
  enemyColor: 'Yellow or magenta read better with red-green colour blindness.',
  reducedFlashes: 'Steadies the weapon light flicker for motion sensitivity.',
  fov: 'Wider shows more and makes distant targets smaller.',
  quality: 'Auto: iGPU low/medium, discrete high. Detail at next map load.',
  fpsCap: 'Cap to 60 or 30 FPS to reduce heat and battery drain.',
  showFps: 'Frames per second in the corner of the screen during a match.',
  showPing: `Round trip to the server. Off, shows ping over ${PING_HIGH} ms for ${PING_SHOW_MS / 1000} s.`,
  killcam: 'After a death, see it again from the eyes of who got you.',
  hudSize: 'Health, ammo, score and the minimap grow or shrink together.',
  volMaster: 'Overall level of everything you hear.',
  volEffects: 'Weapons, footsteps, impacts, explosions and match stings.',
  volAmbience: 'Wind, water, machinery and room tone.',
  volMusic: 'The menu music and the music of a match.',
  soundCheck: 'Plays hit markers, medals and match stings at your levels.',
  volUi: 'Menu and interface sounds.',
  muted: 'Silences the game. Toggle here, or bind Mute sound in Controls.',
  voice: 'Talk with your team. Off: mic never opens.',
  voiceOpenMic: 'On: mic stays live. Off: hold Push to talk.',
  fullscreen: 'Fullscreen at match start. No key: bind Fullscreen in Controls.',
  crosshairPreview: 'Your crosshair at the centre of the screen. Auto follows the weapon.',
  crosshairStyle: 'Auto: a different figure for each weapon class.',
  crosshairColor: 'Pick a preset, or any colour.',
  crosshairSize: 'Length of each arm.',
  crosshairThickness: 'Width of the lines.',
  crosshairGap: 'Space between the centre and the arms.',
  crosshairDynamic: 'The gap opens with your real bullet spread. Off keeps it fixed.',
  crosshairOutline: 'A dark edge that keeps it readable on bright scenes.',
  crosshairOutlineOpacity: 'How dark that edge is.',
  crosshairDot: 'Adds a centre dot to any style. On shows its size.',
  crosshairDotSize: 'Size of the centre dot.',
  crosshairOpacity: 'How solid the crosshair is.',
  crosshairHitColor: 'The marker when your shot lands. Kills stay red.',
  crosshairCode: "Copy yours as a short code, or paste a friend's.",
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

/** Shown once ever when the screen runs at 40 Hz (model.refreshCap), in plain words (firstrun-1). */
export const REFRESH_HINT = 'Your screen is in a power-saving mode that makes the game less smooth. Set it to 60 Hz in your display settings.';

/** What the copied invite link reaches (model.inviteTarget). */
export const INVITE_NOTES = Object.freeze({
  anyone: 'Invite link copied. Anyone can use it.',
  network: 'Link copied. It works on your network only.',
  machine: 'Link copied. It only opens on this computer.',
});
