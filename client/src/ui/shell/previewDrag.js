// The loadout stage's pointer drag (CONTRACT 9.12): the primary pointer's button 0 only, captured on
// the stage so a drag that leaves it keeps turning; a second pointer is ignored while one is active.
// No preventDefault: the sheet's touch-action: pan-y lets a touch still scroll the page vertically.
// 0.01 rad per horizontal pixel.

const RAD_PER_PX = 0.01;

/**
 * @param {HTMLElement} host the element that receives the pointer (the stage viewport)
 * @param {{add: (rad: number) => void, onActive?: (active: boolean) => void, enabled?: () => boolean}} opts
 * @returns {{detach: () => void}}
 */
export function attachDrag(host, opts) {
  const { add, onActive, enabled } = opts;
  let pointer = null;
  let lastX = 0;

  function end() {
    if (pointer === null) return;
    const id = pointer;
    pointer = null;
    try {
      host.releasePointerCapture?.(id);
    } catch {
      // The browser already let the capture go (the pointer ended): nothing left to release.
    }
    onActive?.(false);
  }
  function onDown(e) {
    if (pointer !== null) return;
    if (e.isPrimary === false) return;
    if (e.button !== 0) return;
    if (enabled && !enabled()) return;
    pointer = e.pointerId;
    lastX = e.clientX;
    try {
      host.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that is already gone: the drag still turns on moves that arrive.
    }
    onActive?.(true);
  }
  function onMove(e) {
    if (pointer === null || e.pointerId !== pointer) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    if (dx) add(dx * RAD_PER_PX);
  }
  function onEnd(e) {
    if (pointer === null || e.pointerId !== pointer) return;
    end();
  }
  host.addEventListener('pointerdown', onDown);
  host.addEventListener('pointermove', onMove);
  host.addEventListener('pointerup', onEnd);
  host.addEventListener('pointercancel', onEnd);
  host.addEventListener('lostpointercapture', onEnd);

  return {
    detach() {
      host.removeEventListener('pointerdown', onDown);
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerup', onEnd);
      host.removeEventListener('pointercancel', onEnd);
      host.removeEventListener('lostpointercapture', onEnd);
      end();
    },
  };
}
