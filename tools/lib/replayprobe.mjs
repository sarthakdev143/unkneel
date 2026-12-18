// The replay probe (tools/killcam-check.mjs): what a frame of a replay brought into the world, and
// what it linked on the GPU.
//
// The check asserts that no shader program links on a frame of the visible replay (CONTRACT 7.5 "Killcam",
// 12). When that fails, the log has to say WHICH program linked, WHICH object entered the scene and
// what the replay's own state was at that moment - otherwise the failure reads "1 shader program(s)
// linked on a frame of the replay" and explains nothing.
//
// This module is that explanation. It runs in the page (it needs the world scene and the renderer's
// program list, both of which are the game's own), it watches one stepped frame at a time, and it keeps
// one record per replay: the cut, the end, and what happened between them.
//
// It reads only what the game already has - the scene under `ctx.engine.scene` and the renderer's
// `info.programs` - so nothing in the client has to change for it to work.

/** The appearances listed in one line. */
const MAX_LISTED = 3;

/**
 * The probe, in the page: it watches the world scene and the renderer's program list and keeps one
 * record per replay. Fed one line per stepped frame by the check's stepper.
 * @returns {void}
 */
export const PROBE_INSTALL = () => {
  // These live inside the function on purpose: it is serialized into the page, where the module's own
  // scope does not exist (a constant from here would be undefined there).
  /** How deep the walk goes: a soldier's bones and a gun's parts are inside it; deeper is not what a frame makes. */
  const MAX_DEPTH = 4;
  /** The walk's budget: a big map must not make the check's own frames slow. */
  const MAX_NODES = 4000;
  /** The names listed under one new object (its own subtree). */
  const MAX_SUBTREE = 8;
  /** The frames kept per replay: the ones where something appeared or was made. */
  const MAX_EVENTS = 80;
  const ctx = window.__unkneel.ctx;
  const scene = () => ctx.engine?.scene || null;

  /**
   * The world's objects, four deep: uuid -> { name, type, parent, depth, children }. The uuid is the
   * identity: an object that appears has an uuid the last walk did not hold.
   */
  const walk = () => {
    const nodes = new Map();
    const sc = scene();
    if (!sc) return nodes;
    const stack = [{ obj: sc, uuid: sc.uuid, depth: 0, parent: null }];
    let seen = 0;
    while (stack.length && seen < MAX_NODES) {
      const item = stack.pop();
      seen++;
      const obj = item.obj;
      const rec = { uuid: item.uuid, name: obj.name || '', type: obj.type || '', parent: item.parent, depth: item.depth, children: [] };
      nodes.set(item.uuid, rec);
      if (item.parent && nodes.has(item.parent)) nodes.get(item.parent).children.push(item.uuid);
      if (item.depth >= MAX_DEPTH) continue;
      const kids = obj.children || [];
      for (const kid of kids) stack.push({ obj: kid, uuid: kid.uuid, depth: item.depth + 1, parent: item.uuid });
    }
    return nodes;
  };

  /**
   * What an object brought with it: its own subtree, names and types. The gun that appeared is the
   * geometry it made; the mesh under it is where that geometry lives.
   */
  const subtree = (node, nodes) => {
    const out = [];
    const stack = [...node.children];
    while (stack.length && out.length < MAX_SUBTREE) {
      const rec = nodes.get(stack.pop());
      if (!rec) continue;
      out.push(`${rec.name || '(unnamed)'}:${rec.type}`);
      for (const cid of rec.children) stack.push(cid);
    }
    return out;
  };

  /** Whether an object sits under a soldier (its bones, its mesh, its anchors): its parts, not a stranger. */
  const underSoldier = (rec, nodes) => {
    let p = rec.parent ? nodes.get(rec.parent) : null;
    let guard = 0;
    while (p && guard++ <= MAX_DEPTH) {
      if (p.name === 'soldier') return true;
      p = p.parent ? nodes.get(p.parent) : null;
    }
    return false;
  };

  /**
   * What appeared since the last walk, sorted into the three kinds the report tells apart: a soldier
   * root (the replay's own bodies - expected), a part of one (its bones and its mesh), and everything
   * else (a gun model, a mesh, a name tag: the thing that may have carried the geometry).
   */
  const arrivals = (nodes, prev) => {
    const roots = [];
    const parts = [];
    const others = [];
    for (const rec of nodes.values()) {
      if (prev.has(rec.uuid)) continue;
      if (rec.name === 'soldier') roots.push(rec);
      else if (underSoldier(rec, nodes)) parts.push(rec);
      else others.push(rec);
    }
    return { roots, parts, others };
  };

  /** The world's direct children, named and typed, and how many of them are soldiers. */
  const snapshot = () => {
    const children = [];
    let soldiers = 0;
    for (const c of scene()?.children || []) {
      const name = c.name || '';
      children.push({ name, type: c.type || '' });
      if (name === 'soldier') soldiers++;
    }
    return { children, soldiers };
  };

  /** The replay's own record, as the HUD holds it, and the roster's own view of the world. */
  const replayRecord = () => {
    const rec = ctx.game.getReplay?.() || null;
    const dev = ctx.characters?._dev;
    const ids = [];
    if (rec?.subjectId) ids.push(rec.subjectId);
    const local = ctx.game.getLocalId?.();
    if (local && !ids.includes(local)) ids.push(local);
    const roster = [];
    for (const id of ids) {
      roster.push({ id, live: !!dev?.liveSoldier?.(id), replay: !!dev?.replaySoldier?.(id) });
    }
    return {
      record: rec ? { kind: rec.kind, subjectId: rec.subjectId, victimId: rec.victimId ?? null, phase: rec.phase, label: rec.label, shot: rec.shot, shots: rec.shots, progress: rec.progress, held: rec.held, words: rec.words, pickedReason: rec.pickedReason ?? '' } : null,
      views: ctx.game.getReplayViews?.()?.length ?? null,
      roster,
      corpses: dev?.corpses?.()?.length ?? null,
    };
  };

  const probe = { episodes: [], cur: null, prev: new Map() };

  /** The cut: the first frame the replay is on the screen. What the world held, and what the replay said. */
  const begin = (info) => {
    const cut = snapshot();
    const said = replayRecord();
    probe.cur = {
      cutAt: info.vt,
      cut,
      end: null,
      record: said.record,
      views: said.views,
      roster: said.roster,
      corpses: said.corpses,
      events: [],
      linked: [],
    };
    probe.episodes.push(probe.cur);
  };

  /** The end of the replay: the world on the first frame after it left the screen. */
  const end = () => {
    if (!probe.cur) return;
    probe.cur.end = snapshot();
    probe.cur = null;
  };

  /**
   * One stepped frame: what appeared in the world, what the frame made, and what it linked.
   * @param {{vt: number, mode: string, made: {geometries: number, textures: number, programs: number}, newPrograms?: any[]}} info
   */
  const frame = (info) => {
    const visible = info.mode === 'replay';
    // Outside a replay the walk only refreshes `prev`, the baseline the next cut diffs against. Skip the
    // steady frames (nothing on screen and no replay record warming); the death lead and the Play of the
    // Match's title card still walk, so the cut diffs against the frame right before it.
    if (!visible && !probe.cur) {
      const replay = ctx.game.getReplay?.();
      const warming = info.mode === 'death' || (!!replay && replay.phase !== 'finale');
      if (!warming) return null;
    }
    const nodes = walk();
    const prev = probe.prev;
    probe.prev = nodes;
    if (!visible) {
      end();
      return null;
    }
    if (!probe.cur) begin(info);
    const ep = probe.cur;
    const since = (info.vt - ep.cutAt) / 1000;
    const arr = arrivals(nodes, prev);
    const linked = (info.newPrograms || []).map((p) => ({
      label: p.label,
      name: p.name,
      id: p.id,
      diff: p.diff,
    }));
    for (const l of linked) if (!ep.linked.some((x) => x.label === l.label)) ep.linked.push(l);
    const ev = {
      since,
      made: info.made,
      linked,
      soldiers: arr.roots.length,
      parts: arr.parts.length,
      others: arr.others.map((r) => ({
        name: r.name,
        type: r.type,
        parent: r.parent ? nodes.get(r.parent)?.name || '' : '',
        subtree: subtree(r, nodes),
      })),
    };
    const interesting = info.made.geometries || info.made.textures || info.made.programs || ev.soldiers || ev.others.length;
    if (interesting && ep.events.length < MAX_EVENTS) ep.events.push(ev);
    return ev;
  };

  window.__probe = probe;
  window.__probeFrame = frame;
};

/**
 * The page's probe, drained: every replay it has seen, each with its cut, its end and its events.
 * @param {any} page
 */
export const probeEpisodes = (page) => page.evaluate(() => {
  const p = window.__probe;
  if (!p) return [];
  const out = p.episodes.map((e) => JSON.parse(JSON.stringify(e)));
  p.episodes = [];
  p.cur = null;
  return out;
});

/** The names of a few of a list, with the rest counted. */
const listed = (list, n = MAX_LISTED) => {
  const head = list.slice(0, n).join(', ');
  return list.length > n ? `${head} (+${list.length - n} more)` : head;
};

/**
 * The replay's own record, said in one line: what it was, what it said, and what the roster held.
 * @param {any} ep
 */
const recordLine = (ep) => {
  const r = ep.record || {};
  const bits = [
    `kind=${r.kind ?? '-'}`,
    `phase=${r.phase ?? '-'}`,
    `label=${r.label ?? '-'}`,
    `subject=${r.subjectId ?? '-'}`,
    `victim=${r.victimId ?? '-'}`,
    `shot=${r.shot ?? '-'}/${r.shots ?? '-'}`,
    `progress=${(r.progress ?? 0).toFixed(2)}`,
    `held=${r.held ? 'yes' : 'no'}`,
    `words=${JSON.stringify(r.words ?? [])}`,
    `picked=${r.pickedReason || '-'}`,
  ];
  return bits.join(' ');
};

/** The roster's own view of the world at the cut: which bodies are live, which are the replay's, and the corpses. */
const rosterLine = (ep) => {
  const bits = [];
  for (const r of ep.roster || []) bits.push(`${r.id}: live=${r.live ? 'yes' : 'no'} replay=${r.replay ? 'yes' : 'no'}`);
  bits.push(`corpses=${ep.corpses ?? '-'}`);
  bits.push(`replay views=${ep.views ?? '-'}`);
  return bits.join(' ');
};

/**
 * The world's direct children at the cut and at the end: what came into the scene with the replay and
 * what left it again.
 * @param {any} ep
 */
const sceneLine = (ep) => {
  const cut = ep.cut || { children: [], soldiers: 0 };
  const end = ep.end || { children: [], soldiers: 0 };
  const key = (c) => `${c.name}:${c.type}`;
  const before = new Map(cut.children.map((c) => [key(c), (new Map())]));
  const count = (list) => {
    const m = new Map();
    for (const c of list) m.set(key(c), (m.get(key(c)) || 0) + 1);
    return m;
  };
  const a = count(cut.children);
  const b = count(end.children);
  const appeared = [];
  const gone = [];
  for (const [k, n] of b) {
    const d = n - (a.get(k) || 0);
    if (d > 0) appeared.push(`${k}${d > 1 ? ` x${d}` : ''}`);
  }
  for (const [k, n] of a) {
    const d = n - (b.get(k) || 0);
    if (d > 0) gone.push(`${k}${d > 1 ? ` x${d}` : ''}`);
  }
  return `at the cut ${cut.children.length} children (${cut.soldiers} soldier(s)), at the end ${end.children.length} children (${end.soldiers} soldier(s)); appeared: ${appeared.length ? listed(appeared) : 'none'}; disappeared: ${gone.length ? listed(gone) : 'none'}`;
};

/**
 * One frame's arrivals, said in one line: the soldiers that came (expected), and everything else (the
 * thing that may have carried the geometry).
 * @param {any} ev
 */
const arrivalsLine = (ev) => {
  const bits = [];
  if (ev.soldiers) bits.push(`${ev.soldiers} soldier root(s)`);
  if (ev.parts) bits.push(`${ev.parts} part(s) of a soldier`);
  for (const o of ev.others) {
    const sub = o.subtree.length ? ` -> [${o.subtree.join(', ')}]` : '';
    bits.push(`${o.name || '(unnamed)'}:${o.type} under ${o.parent || '(the scene)'}${sub}`);
  }
  return bits.join('; ');
};

/**
 * The probe's record of a replay, said as the check's INFO lines: the cut, the world, and every frame
 * of the replay that made something or let something in.
 * @param {string} name the check's name for this death or moment
 * @param {any} ep the page's record of the replay
 * @returns {string[]} the lines to print
 */
export function reportReplay(name, ep) {
  if (!ep) return [];
  const lines = [];
  lines.push(`INFO ${name}: the replay's cut: ${recordLine(ep)}`);
  lines.push(`INFO ${name}: the roster at the cut: ${rosterLine(ep)}`);
  lines.push(`INFO ${name}: the world ${sceneLine(ep)}`);
  for (const ev of ep.events || []) {
    const m = ev.made || {};
    const made = `made ${m.geometries || 0} geometr(y/ies), ${m.textures || 0} texture(s), ${m.programs || 0} program(s)`;
    if (ev.linked && ev.linked.length) {
      const names = ev.linked.map((l) => l.label).join(', ');
      const diffs = ev.linked.filter((l) => l.diff).map((l) => `${l.label}: ${l.diff}`);
      lines.push(`INFO ${name}: +${ev.since.toFixed(2)}s into the replay a program linked (${names}); ${made}${diffs.length ? `; cache key: ${diffs.join(' | ')}` : ''}`);
    }
    if (m.geometries || m.textures) {
      const arr = arrivalsLine(ev);
      lines.push(`INFO ${name}: +${ev.since.toFixed(2)}s into the replay the frame ${made}${arr ? `; the world gained: ${arr}` : ''}`);
    } else if (ev.soldiers || ev.others.length) {
      const arr = arrivalsLine(ev);
      if (arr) lines.push(`INFO ${name}: +${ev.since.toFixed(2)}s into the replay the world gained: ${arr}`);
    }
  }
  return lines;
}

/**
 * The programs that linked on a frame of the replay, named for the failure's own line.
 * @param {any} ep
 * @returns {string[]} the labels
 */
export function replayPrograms(ep) {
  if (!ep) return [];
  return (ep.linked || []).map((l) => l.label);
}
