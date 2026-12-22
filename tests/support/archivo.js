// The bundled Archivo variable font (CONTRACT 10.2/10.3) at the instance the shell's titles and
// figures use: wdth 62, wght 600. Advance widths in em, read from
// client/src/ui/fonts/archivo-latin-wdth-wght-normal.woff2 (upem 1000) with fontTools instanced at
// wdth 62 / wght 600. Enough characters for the longest price lines and the longest dialog title;
// kerning is not counted (it only narrows a run, so a fit measured here is a fit on screen).
const ARCHIVO_62_600 = Object.freeze({
  ' ': 0.125, '+': 0.486, ',': 0.2, 0: 0.406, 2: 0.406, 9: 0.405,
  C: 0.495, D: 0.496, E: 0.441, F: 0.387, H: 0.494, M: 0.644, O: 0.53, R: 0.484, S: 0.436, U: 0.486, Y: 0.478,
  a: 0.405, c: 0.382, e: 0.398, i: 0.193, l: 0.192, p: 0.402, r: 0.248, u: 0.397,
});

/** The advance of `s` in em at that instance. A character with no entry fails loudly. @param {string} s */
export function emOf(s) {
  return [...s].reduce((sum, ch) => {
    const w = ARCHIVO_62_600[ch];
    if (w === undefined) throw new Error(`no advance for "${ch}": read it from the bundled Archivo and add it`);
    return sum + w;
  }, 0);
}
