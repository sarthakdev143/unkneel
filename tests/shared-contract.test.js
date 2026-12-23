// docs/CONTRACT.md mirrors parts of shared/. These checks fail when the two
// drift apart, so "the text and the code agree" is enforced, not hoped for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EV } from '../shared/events.js';
import { EVENT_WIRE, PLAYER_STATE_WIRE_LENGTH, HOT } from '../shared/protocol.js';
import { PLAYER_STATE_FIELDS } from '../shared/playerState.js';
import * as constants from '../shared/constants.js';
import { PROP_LIST } from '../shared/props.js';
import { MAP_IDS, getMapMeta } from '../shared/maps/index.js';
import { WEAPON_LIST } from '../shared/weapons.js';

const root = new URL('..', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const doc = read('docs/CONTRACT.md');

function section(startHeading, endHeading) {
  const a = doc.indexOf(startHeading);
  assert.ok(a >= 0, `heading "${startHeading}" exists`);
  const b = endHeading ? doc.indexOf(endHeading, a + startHeading.length) : doc.length;
  assert.ok(b > a, `heading "${endHeading}" follows`);
  return doc.slice(a, b);
}

test('cylinder, rounds and interiorAmbient are in the types and the map section', () => {
  const types = read('shared/types.js');
  assert.match(types, /@property \{number\} interiorAmbient/);
  assert.match(types, /@property \{Round\[\]\} rounds/);
  const maps = section('### 5.6 `shared/maps/`', '### 5.7');
  assert.match(maps, /`cylinder\(a3, b3, radius, surface/);
});

test('section 3 reproduces shared/types.js verbatim', () => {
  const part = section('## 3. Data shapes', '## 4. Protocol');
  const m = part.match(/```js\n([\s\S]*?)\n```/);
  assert.ok(m, 'section 3 has a js block');
  assert.equal(m[1].trimEnd(), read('shared/types.js').trimEnd());
});

test('the EV tables of section 8 and shared/events.js list the same names and strings', () => {
  const part = section('## 8. Event bus', '## 9. Client module APIs');
  const rows = new Map();
  for (const m of part.matchAll(/^\| `([A-Z][A-Z0-9_]*)` \| `([a-z]+:[a-z]+)` \|/gm)) {
    assert.ok(!rows.has(m[1]), `${m[1]} is documented once`);
    rows.set(m[1], m[2]);
  }
  assert.deepEqual(Object.fromEntries([...rows].sort()), Object.fromEntries(Object.entries(EV).sort()));
  // Every EV.NAME mentioned anywhere in the contract exists.
  for (const m of doc.matchAll(/\bEV\.([A-Z][A-Z0-9_]*)\b/g)) {
    if (m[1] === 'UPPER_SNAKE') continue; // the naming rule in 2.5
    assert.ok(m[1] in EV, `EV.${m[1]} (mentioned in the contract) exists`);
  }
});

test('the event wire table of 4.5 matches EVENT_WIRE', () => {
  const part = section('### 4.5 Hot message layouts', '### 4.6');
  for (const [type, code, fields] of EVENT_WIRE) {
    const want = `| \`${type}\` | ${code} | ${fields.map(([n, k]) => `\`${n}:${k}\``).join(' ')} |`;
    assert.ok(part.includes(want), `row for ${type}: ${want}`);
  }
  const documented = [...part.matchAll(/^\| `([a-z]+)` \| (\d+) \| `/gm)].map((m) => m[1]);
  assert.deepEqual(documented, EVENT_WIRE.map((d) => d[0]));
});

test('the self wire table of 4.5 matches PLAYER_STATE_FIELDS', () => {
  const part = section('### 4.5 Hot message layouts', '### 4.6');
  let k = 0;
  for (const [name, kind] of PLAYER_STATE_FIELDS) {
    const width = kind === 'n2' || kind === 'w2' ? 2 : 1;
    const index = width === 2 ? `${k}–${k + 1}` : `${k}`;
    assert.ok(part.includes(`| ${index} | \`${name}\` | \`${kind}\` |`) || part.includes(` ${index} | \`${name}\` | \`${kind}\` |`), `${index} ${name} ${kind}`);
    k += width;
  }
  assert.equal(k, PLAYER_STATE_WIRE_LENGTH);
  assert.ok(part.includes(`Total wire length: ${PLAYER_STATE_WIRE_LENGTH} elements.`));
});

// shortcut: pins the 4.5 snapshot flags byte only; the 19-element JSON snapshot array's
// element order (CRITIQUE 2.3's other half) is pinned in the test right below this one.
test('the snapshot flags byte of 4.5 documents every SNAP_ bit of shared/protocol.js', () => {
  const part = section('### 4.5 Hot message layouts', '### 4.6');
  const line = part.split('\n').find((l) => /^u8\s+flags\b/.test(l));
  assert.ok(line, 'the u8 flags line exists');
  const documented = new Set(
    line.replace(/^u8\s+flags\s+/, '').split(' · ').map((seg) => {
      const m = /^(\d+) [a-z]/.exec(seg.trim());
      assert.ok(m, `each documented bit reads "<bit> <meaning>": ${seg.trim()}`);
      return Number(m[1]);
    }),
  );
  const proto = read('shared/protocol.js');
  const named = new Map();
  for (const m of proto.matchAll(/^const (SNAP_[A-Z_]+) = (\d+);$/gm)) named.set(m[1], Number(m[2]));
  assert.ok(named.size >= 6, 'the SNAP_ bits exist');
  // Every documented bit is a constant, and every constant is documented.
  assert.deepEqual([...documented].sort((a, b) => a - b), [...named.values()].sort((a, b) => a - b), 'flags line bits == SNAP_ constants');
  // The reader's known-mask covers exactly those bits (a new bit neither side knows is silent).
  const mask = /^const SNAP_KNOWN_MASK = (.+);$/m.exec(proto)?.[1];
  assert.ok(mask, 'SNAP_KNOWN_MASK exists');
  const masked = new Set(
    mask.split('|').map((t) => {
      const term = t.trim();
      return /^\d+$/.test(term) ? Number(term) : (named.get(term) ?? assert.fail(`unknown mask term ${term}`));
    }),
  );
  assert.deepEqual([...masked].sort((a, b) => a - b), [...documented].sort((a, b) => a - b), 'SNAP_KNOWN_MASK == documented bits');
});

test('the 19-element snapshot array of 4.5 is in shared/protocol.js order', () => {
  const part = section('### 4.5 Hot message layouts', '### 4.6');
  // The fenced array under "array of 19 elements", comments stripped, split on its commas.
  const block = /array of 19 elements[\s\S]*?```\n([\s\S]*?)\n```/.exec(part);
  assert.ok(block, 'the snapshot array block exists');
  const documented = block[1]
    .split('\n').map((l) => l.replace(/\/\/.*$/, '').trim()).join('\n')
    .replace(/^\[\s*/, '').replace(/\s*\]$/, '')
    .split(',').map((t) => t.trim().replace(/\s*\|\s*0$/, ''));
  assert.equal(documented.length, 19, 'the block enumerates 19 elements');
  // The block names the score pair the MatchInfo way and the byte by value; the frame does not.
  const alias = (n) => ({ 3: 'HOT.SNAPSHOT', scoreAlpha: 'scoreA', scoreBravo: 'scoreB' }[n] ?? n);
  const want = documented.map(alias);

  const proto = read('shared/protocol.js');
  // The write: the reader's decodeSnapshot([...]) literal, split on its top-level commas.
  const at = proto.indexOf('decodeSnapshot([');
  assert.ok(at >= 0, 'the reader builds the array literal');
  const open = proto.indexOf('[', at);
  let depth = 0;
  let close = -1;
  for (let i = open; i < proto.length; i++) {
    if ('([{'.includes(proto[i])) depth++;
    else if (')]}'.includes(proto[i]) && --depth === 0) { close = i; break; }
  }
  assert.ok(close > open, 'the array literal closes');
  const coded = [];
  depth = 0;
  let cur = '';
  for (const ch of proto.slice(open + 1, close)) {
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) { coded.push(cur); cur = ''; } else cur += ch;
  }
  coded.push(cur);
  const codeName = (e) => ((e.match(/rowsOf\((\w+)/) ?? e.match(/^\s*([\w.]+)/)) ?? assert.fail(`unnamed element: ${e}`))[1];
  assert.equal(HOT.SNAPSHOT, Number(documented[0]), 'the block names the snapshot byte');
  assert.deepEqual(coded.map((e) => codeName(e.trim())), want, 'coded order == documented order');

  // The read: decodeSnapshot builds each property from that very index (first match wins —
  // a[17] is read again inside control's own expression). a[0] is the type byte, never read back.
  const body = /export function decodeSnapshot\(a\) \{([\s\S]*?)\n\}/.exec(proto)?.[1];
  assert.ok(body, 'decodeSnapshot exists');
  const reads = new Map();
  for (const m of body.matchAll(/(\w+): \[a\[(\d+)\], a\[(\d+)\]\]|(\w+): a\[(\d+)\]/g)) {
    const idx = m[1] ? [Number(m[2]), Number(m[3])] : [Number(m[5])];
    for (const i of idx) if (!reads.has(i)) reads.set(i, m[1] ?? m[4]);
  }
  const prop = (n) => (n === 'scoreA' || n === 'scoreB' ? 'teamScores' : n);
  assert.equal(reads.size, 18, 'decodeSnapshot reads exactly a[1..18]');
  for (let i = 1; i < 19; i++) assert.equal(reads.get(i), prop(want[i]), `a[${i}] reads ${want[i]}`);
});

test('the binary snapshot block of 4.5 lists the field order of writeSnapshot and the reader', () => {
  const part = section('### 4.5 Hot message layouts', '### 4.6');
  const block = /```\n(u8\s+3\b[\s\S]*?)\n```/.exec(part);
  assert.ok(block, 'the binary snapshot block exists');
  const documented = [];
  for (const line of block[1].split('\n')) {
    if (/^\s/.test(line)) continue; // continuation lines
    const t = line.trim();
    let m;
    if (/^u8\s+3\b/.test(t)) m = ['HOT.SNAPSHOT'];
    else if (/^uv\s+seq\b/.test(t)) m = ['seq'];
    else if (/^uv\s+back\b/.test(t)) m = ['back'];
    else if (/^u8\s+flags\b/.test(t)) m = ['flags'];
    else if ((m = /^num\s+(.+)$/.exec(t))) m = m[1].replace(/\s{2,}.*$/, '').split(',').map((s) => s.trim());
    else if ((m = /^table\s+(\w+)\b/.exec(t))) m = m.slice(1);
    else if ((m = /^\[(\w+)\]/.exec(t))) m = m.slice(1);
    else if (/^events\b/.test(t)) m = ['events'];
    assert.ok(m, `recognised layout line: ${t}`);
    documented.push(...m);
  }
  // The block names the score pair the MatchInfo way and the byte by value.
  const alias = (n) => ({ 3: 'HOT.SNAPSHOT', scoreAlpha: 'scoreA', scoreBravo: 'scoreB' }[n] ?? n);
  const want = documented.map(alias);

  const proto = read('shared/protocol.js');
  const head = /^const HEAD = \[([^\]]+)\];$/m.exec(proto);
  assert.ok(head, 'HEAD exists');
  const headNames = head[1].split(',').map((s) => s.trim().replace(/^'|'$/g, ''));

  // The write: the calls of writeSnapshot in source order.
  const writeBody = /export function writeSnapshot\(w, cur, base, events\) \{([\s\S]*?)\n\}/.exec(proto)?.[1];
  assert.ok(writeBody, 'writeSnapshot exists');
  const writeMarks = [
    [/w\.u8\(HOT\.SNAPSHOT\)/, ['HOT.SNAPSHOT']],
    [/w\.uv\(cur\.seq\)/, ['seq']],
    [/w\.uv\(base \? cur\.seq - base\.seq : 0\)/, ['back']],
    [/w\.u8\([^\n]*SNAP_SELF/, ['flags']],
    [/for \(let i = 0; i < HEAD\.length; i\+\+\) w\.num\(/, headNames],
    [/if \(cur\.self\) writeSelf\(/, ['self']],
    [/writeTable\(w, PUBLIC_ROW,/, ['players']],
    [/writeTable\(w, PROJECTILE_ROW,/, ['projectiles']],
    [/writeTable\(w, SMOKE_ROW,/, ['smokes']],
    [/writeTable\(w, SCORE_ROW,/, ['scores']],
    [/if \(cur\.bomb\)/, ['bomb']],
    [/if \(cur\.revives && cur\.revives\.length\)/, ['revives']],
    [/if \(cur\.control !== null && cur\.control !== undefined\)/, ['control']],
    [/if \(cur\.zombies\)/, ['zombies']],
    [/w\.bytes\(events\)/, ['events']],
  ];
  const codedWrite = [];
  for (const [re, names] of writeMarks) {
    const hits = [...writeBody.matchAll(new RegExp(re.source, 'g'))];
    assert.equal(hits.length, 1, `writeSnapshot has one ${re.source}`);
    codedWrite.push({ at: hits[0].index, names });
  }
  codedWrite.sort((a, b) => a.at - b.at);
  assert.deepEqual(codedWrite.flatMap((x) => x.names), want, 'documented order == writeSnapshot order');

  // The read: the calls of readFrame in source order.
  const readBody = /function readFrame\(bytes\) \{([\s\S]*?)return snap;/.exec(proto)?.[1];
  assert.ok(readBody, 'readFrame exists');
  const readMarks = [
    [/if \(r\.u8\(\) !== HOT\.SNAPSHOT\) return null;/, ['HOT.SNAPSHOT']],
    [/const seq = r\.uv\(\);/, ['seq']],
    [/const back = r\.uv\(\);/, ['back']],
    [/const flags = r\.u8\(\);/, ['flags']],
    [/const tick = head\('tick'\);[\s\S]*?const round = head\('round'\);/, headNames],
    [/const self = flags & SNAP_SELF \? readSelf\(/, ['self']],
    [/const players = readTable\(r, PUBLIC_ROW,/, ['players']],
    [/const projectiles = readTable\(r, PROJECTILE_ROW,/, ['projectiles']],
    [/const smokes = readTable\(r, SMOKE_ROW,/, ['smokes']],
    [/const scores = readTable\(r, SCORE_ROW,/, ['scores']],
    [/const bomb = flags & SNAP_BOMB \?/, ['bomb']],
    [/if \(flags & SNAP_REVIVES\) \{/, ['revives']],
    [/const control = flags & SNAP_CONTROL \? r\.u8\(\) : null;/, ['control']],
    [/if \(flags & SNAP_ZOMBIES\) \{/, ['zombies']],
    [/const events = readEvents\(r\);/, ['events']],
  ];
  const codedRead = [];
  for (const [re, names] of readMarks) {
    const hits = [...readBody.matchAll(new RegExp(re.source, 'g'))];
    assert.equal(hits.length, 1, `readFrame has one ${re.source}`);
    codedRead.push({ at: hits[0].index, names });
  }
  codedRead.sort((a, b) => a.at - b.at);
  assert.deepEqual(codedRead.flatMap((x) => x.names), want, 'documented order == readFrame order');
});

test('the design tokens of 10.2 are exactly shared/ui/tokens.css', () => {
  const part = section('### 10.2 Design tokens', '### 10.3');
  const m = part.match(/```css\n([\s\S]*?)\n```/);
  assert.ok(m);
  const css = read('shared/ui/tokens.css');
  assert.equal(css.slice(css.indexOf(':root {')).trimEnd(), m[1].trimEnd());
  // layers.css sizes exactly the elements of 10.1 and nothing a UI owner styles.
  const layers = read('shared/ui/layers.css');
  for (const sel of ['#app', '#gl', '.bl-layer', '#layer-hud', '#layer-shell', '#layer-overlay', '#layer-dev']) assert.ok(layers.includes(`${sel} {`), sel);
  for (const sel of ['#gl', '#layer-hud', '#layer-shell', '#layer-overlay', '#layer-dev']) assert.ok(section('### 10.1 DOM layers', '### 10.2').includes(`id="${sel.slice(1)}"`), `10.1 declares ${sel}`);
});

test('the constants digest of 13.1 quotes the real values', () => {
  const part = section('### 13.1 Constants digest', '### 13.2');
  const block = part.match(/```js\n([\s\S]*?)\n```/)[1];
  let checked = 0;
  // An entry may run on over indented lines (TEAM_KIT): join them to the line that names it.
  const entries = [];
  for (const line of block.split('\n')) {
    if (/^\s+\S/.test(line) && entries.length && !/^[A-Z][A-Z0-9_]* = /.test(line)) entries[entries.length - 1] += ` ${line.trim()}`;
    else entries.push(line);
  }
  /** Every leaf a number, at any depth (TEAM_KIT's per-team kits). */
  const numericTree = (o) => o && typeof o === 'object' && !Array.isArray(o) && Object.values(o).every((v) => typeof v === 'number' || numericTree(v));
  for (const line of entries) {
    const m = line.match(/^([A-Z][A-Z0-9_]*) = ([^/]+?)\s*(\/\/.*)?$/);
    if (!m || !(m[1] in constants)) continue;
    const actual = constants[m[1]];
    const text = m[2].trim();
    if (typeof actual === 'number') {
      const quoted = Number(text);
      if (Number.isNaN(quoted)) continue; // expressions such as 1 / 60
      assert.ok(Math.abs(quoted - actual) < 1e-4, `${m[1]}: contract says ${text}, code has ${actual}`);
      checked++;
    } else if (typeof actual === 'string') {
      assert.equal(text.replace(/^'|'$/g, ''), actual, m[1]);
      checked++;
    } else if (actual && typeof actual === 'object' && !Array.isArray(actual) && Object.values(actual).every((v) => typeof v === 'number')) {
      const quoted = Object.fromEntries([...text.matchAll(/([A-Za-z_][A-Za-z0-9_]*): (-?[0-9.]+)/g)].map((x) => [x[1], Number(x[2])]));
      assert.deepEqual(quoted, { ...actual }, m[1]);
      checked++;
    } else if (numericTree(actual)) {
      // A nested object literal: keys quoted, hex as decimal, then JSON.
      const json = text.replace(/([{,]\s*)([A-Za-z_0-9]+):/g, '$1"$2":').replace(/0x[0-9a-fA-F]+/g, (h) => String(parseInt(h, 16)));
      assert.deepEqual(JSON.parse(json), JSON.parse(JSON.stringify(actual)), m[1]);
      checked++;
    }
  }
  assert.ok(checked >= 60, `enough constants were compared (${checked})`);
});

test('catalogue facts quoted in prose stay true', () => {
  const props = section('### 13.5 Props', '### 13.6');
  assert.ok(props.includes(`${PROP_LIST.length} props.`));
  for (const p of PROP_LIST) {
    assert.ok(props.includes(`| \`${p.id}\` |`), `prop ${p.id} has a row`);
    if (p.decals) assert.ok(props.split('**decals**')[1].split('\n\n')[0].includes(`\`${p.id}\``), `${p.id} is listed as taking decals`);
  }
  const weapons = section('### 13.2 Weapons', '### 13.3');
  for (const w of WEAPON_LIST) assert.ok(weapons.includes(`| ${w.index} | \`${w.id}\` | ${w.name} |`), `weapon ${w.id}`);
  // Renamed or removed things must not linger in the text.
  for (const stale of ['CMD_STARVE_REPEAT_TICKS', 'client/src/core/events.js`,', 'ui/styles/tokens.css` (exactly']) assert.ok(!doc.includes(stale), `stale reference: ${stale}`);
});

test('the map catalogue names every MAP_IDS id: the 5.6 registry prose and the 13.6 table', () => {
  const ids = [...MAP_IDS];
  const reg = section('### 5.6 `shared/maps/`', '### 5.7');
  const prose = /known ids are ([\s\S]*?) in that lobby order\./.exec(reg);
  assert.ok(prose, '5.6 still lists the registry ids');
  assert.deepEqual([...prose[1].matchAll(/`([a-z]+)`/g)].map((m) => m[1]), ids, '5.6 registry prose');
  const table = section('### 13.6 Medals, room settings, maps', '## 14');
  const rows = [...table.matchAll(/^\| `([a-z]+)` \| [^|\n]+ \| (yes|no) \| `shared\/maps\//gm)].map((m) => [m[1], m[2]]);
  assert.deepEqual(rows, ids.map((id) => [id, getMapMeta(id).devOnly ? 'yes' : 'no']), '13.6 Maps table');
});
