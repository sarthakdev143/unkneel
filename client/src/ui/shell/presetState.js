// What the Quality row says beside its options while a preset is prepared (CONTRACT 9.12). A picked
// preset goes in only once its shader programs are compiled (render/presetSwitch.js), which takes
// 20-40 s on an Intel HD 4000: without a word the pick looks ignored. The engine reports
// getQuality().pending and .progress; this turns them into "Preparing… 40%" while it works and
// "Ready" for a moment once the picked preset is in force. Pure logic.

/** How long "Ready" stays after the preset goes in. */
export const READY_MS = 2000;

export function createPresetState() {
  /** The preset being prepared at the last look. */
  let preparing = null;
  let readyUntil = 0;
  return {
    /**
     * @param {{preset?: string, pending?: string|null, progress?: number|null} | null | undefined} quality the engine's getQuality()
     * @param {number} now milliseconds
     * @returns {string} '' when there is nothing to say
     */
    text(quality, now) {
      const pending = quality && typeof quality.pending === 'string' ? quality.pending : null;
      if (pending) {
        preparing = pending;
        readyUntil = 0;
        const pct = Math.max(0, Math.min(99, Math.floor((Number(quality.progress) || 0) * 100)));
        return `Preparing… ${pct}%`;
      }
      // It went in (not dropped for the one already in force: that pick says nothing).
      if (preparing !== null && quality?.preset === preparing) readyUntil = now + READY_MS;
      preparing = null;
      return now < readyUntil ? 'Ready' : '';
    },
    /** A preset is being prepared (the last look said so). */
    busy: () => preparing !== null,
  };
}
