// The Chrome the browser tools drive, and how it draws WebGL. On the owner's Windows laptop: the system
// Chrome on its GPU through ANGLE's Direct3D 11 (AGENTS.md rule 8), as the tools always did. Elsewhere
// the environment says: CHROME is the executable (CI: the runner's preinstalled Google Chrome), and
// UNKNEEL_GL=swiftshader draws in software through ANGLE's SwiftShader (a Linux runner has no GPU; the
// flags tools/fpshots.mjs uses).

const WINDOWS_CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

/**
 * $CHROME, else `fallback`: by default the system Chrome on Windows, elsewhere undefined (Playwright's own).
 * @param {string} [fallback]
 */
export function chromePath(fallback = process.platform === 'win32' ? WINDOWS_CHROME : undefined) {
  return process.env.CHROME || fallback;
}

/** The WebGL flags: the GPU through ANGLE's D3D11, or SwiftShader when UNKNEEL_GL=swiftshader. */
export function glArgs() {
  if (process.env.UNKNEEL_GL === 'swiftshader') return ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  return ['--use-angle=d3d11', '--enable-gpu'];
}

/** Whether the environment chose the flags (UNKNEEL_GL set): a tool that adds none by default adds them then. */
export const glChosen = () => !!process.env.UNKNEEL_GL;
