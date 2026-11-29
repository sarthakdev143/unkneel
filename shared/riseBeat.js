// RISE's beat (firstmin-2, CONTRACT 9.13 "Rise"): the moment a downed player stands back up, played by
// presentation alone (the shared sim's time is never slowed: it is deterministic and multiplayer). Every
// layer that plays it derives from this one length and is at rest by its end: the HUD's RISEN stamp, fx's
// flash, the camera's lift off the knee and its field-of-view punch, and audio's duck under the stinger.
// Nothing in it blocks a control. Presentation only: not part of BUILD_ID's rules (shared/build.js).

/** How long the rise's beat lasts, milliseconds (under 0.8 s). */
export const RISE_BEAT_MS = 700;

/**
 * Where in the beat (a fraction of RISE_BEAT_MS) the RISEN stamp starts lifting away: the medal stamp's
 * UNKNEELED lands from here (streaks), so the two hand over in one beat, RISEN going up as UNKNEELED
 * comes down under it, with no dead air between them and no second flash.
 */
export const RISE_LIFT = 0.7;
