/** A Fisher–Yates shuffle bag. A draw never consumes a second turn to avoid a repeat. */
export function createMapBag(random, getIds) {
  let ids = '';
  let bag = [];

  function refill(avoid = '') {
    const all = getIds();
    ids = all.join('\0');
    bag = all.slice();
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    if (bag.length > 1 && bag[bag.length - 1] === avoid) {
      const j = Math.floor(random() * (bag.length - 1));
      [bag[bag.length - 1], bag[j]] = [bag[j], bag[bag.length - 1]];
    }
  }

  return {
    draw(avoid = '') {
      const available = getIds();
      if (available.join('\0') !== ids) refill(avoid);
      if (available.length === 0) return '';
      if (bag.length === 0) refill(avoid);
      let index = bag.length - 1;
      if (bag[index] === avoid && bag.length > 1) {
        index = Math.floor(random() * (bag.length - 1));
      }
      return bag.splice(index, 1)[0];
    },
    reset(spent = '') {
      refill(spent);
      if (spent) bag = bag.filter((id) => id !== spent);
    },
    putBack(id) {
      if (!getIds().includes(id) || bag.includes(id)) return;
      // Returned maps go anywhere but the top (next draw): a failed start must not redraw the
      // same map. When the cycle is exhausted, a fresh cycle folds it in avoiding it as next.
      if (bag.length === 0) refill(id);
      else bag.splice(Math.floor(random() * bag.length), 0, id);
    },
  };
}
