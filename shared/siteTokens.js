// The placeholders client/index.html and client/public/site.webmanifest carry
// (CONTRACT 6.1): the page's own origin, the game's name, and the optional
// analytics IDs (GA4, Clarity). The game server fills them per request
// (server/static.js), the Vite dev server in dev (vite.config.js); the build
// keeps them. Pure string work, no Node APIs, so the Docker build stage (which
// copies shared/) can load it with the config.

import { GAME_NAME_PARTS } from './constants.js';

/** Stands for the page's own origin (`scheme://host[:port]`) in index.html; '' when unknown. */
export const SITE_ORIGIN_TOKEN = '__SITE_ORIGIN__';
/** The game's name (GAME_NAME_PARTS joined) in index.html and site.webmanifest. */
export const GAME_NAME_TOKEN = '__GAME_NAME__';
/** The wordmark's first half (the boot splash). */
export const GAME_NAME_HEAD_TOKEN = '__GAME_NAME_HEAD__';
/** The wordmark's accent half (the boot splash). */
export const GAME_NAME_TAIL_TOKEN = '__GAME_NAME_TAIL__';
/** The owner's GA4 measurement id (G-...), '' when analytics is off. */
export const GA_ID_TOKEN = '__GA_ID__';
/** The owner's Microsoft Clarity project id, '' when it is off. */
export const CLARITY_ID_TOKEN = '__CLARITY_ID__';

/**
 * A page or manifest with its tokens filled in.
 * @param {string} text @param {string} origin @param {ReadonlyArray<string>} [gameName] the two halves
 * @param {{ga?: string, clarity?: string}} [analytics] the third-party analytics ids (none by default)
 */
export function fillTokens(text, origin, gameName = GAME_NAME_PARTS, analytics = {}) {
  return text
    .replaceAll(GAME_NAME_HEAD_TOKEN, gameName[0])
    .replaceAll(GAME_NAME_TAIL_TOKEN, gameName[1])
    .replaceAll(GAME_NAME_TOKEN, gameName.join(''))
    .replaceAll(SITE_ORIGIN_TOKEN, origin)
    .replaceAll(GA_ID_TOKEN, analytics.ga || '')
    .replaceAll(CLARITY_ID_TOKEN, analytics.clarity || '');
}
