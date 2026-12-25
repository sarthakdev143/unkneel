// A small CSS cascade for the tests: which value of a property an element gets from the real sheets,
// by specificity, order and !important, with inheritance for the properties that inherit. Enough of
// CSS for the HUD's and the shell's flat sheets: class, tag and attribute selectors, :not(), the
// descendant and child combinators. A rule that needs a state the test cannot have (:hover, :focus,
// :root[data-input=...], a pseudo-element) never matches; @media blocks are left out (the desktop
// view). Not a test file: tests/*.test.js import it.
import { readFileSync } from 'node:fs';

/**
 * The `:root` custom properties of a sheet (design tokens), as their raw values — the cascade
 * never matches `:root` rules, so a test that needs a token's value (a contrast ratio, a size)
 * reads it here instead of re-reading the file. Later declarations win, as in CSS.
 * `rootVarsAt(url)` is the file form (the Tier 6.1 seam: tests call this, not readFileSync).
 * @param {string} text the sheet's css
 * @returns {Map<string, string>}
 */
export function rootVars(text) {
  const out = new Map();
  for (const rule of parseSheet(text)) {
    if (!rule.selectors.includes(':root')) continue;
    for (const [prop, d] of rule.decls) if (prop.startsWith('--')) out.set(prop, d.value);
  }
  // Token values often chain (--bl-size-hud-l: var(--bl-size-hud) or a calc); tests that do
  // arithmetic on them need the resolved number, not the reference. Resolve ONE level of
  // var() against this same map (a token defined in terms of another token).
  const resolve = (v) => v.replace(/var\((--[\w-]+)\)/g, (m, name) => out.get(name) ?? m);
  for (const [k, v] of out) out.set(k, resolve(v));
  return out;
}

/** @param {string|URL} url a sheet's url or path @returns {Map<string, string>} its :root vars */
export function rootVarsAt(url) {
  return rootVars(readFileSync(url, 'utf8'));
}

/**
 * A sheet's text with comments stripped, read once here — the Tier 6.1 seam for the many
 * suites whose rule-level assertions (regex over one sheet's body) need the sheet text, not
 * a source pin in the test file. `sheetAt(url)` is the file form; `parseSheet` still parses.
 * @param {string|URL} url a sheet's url or path
 * @returns {string} the sheet's css, comments removed
 */
export function sheetAt(url) {
  return readFileSync(url, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
}

/** @param {string|URL} url a sheet's url or path @returns {ReturnType<typeof parseSheet>} its rules */
export function rulesAt(url) {
  return parseSheet(readFileSync(url, 'utf8'));
}

/**
 * A source file's text, read once here — the Tier 6.1 seam for the few suites whose
 * call-site lint genuinely scans source (e.g. hud-widgets' pulse() census, whose comment
 * says why driving cannot prove it). The read lives in the harness, not the test file.
 * @param {string|URL} url the file's url or path
 * @returns {string} the file's text
 */
export function textAt(url) {
  return readFileSync(url, 'utf8');
}

/**
 * A sheet's text with whitespace runs collapsed to one space — the raw-text form the
 * uishell-model pin reads base.css in (its regexes match across line breaks). Same seam
 * family as sheetAt; kept separate so sheetAt's comment-strip stays the only transform
 * its callers expect.
 * @param {string|URL} url a sheet's url or path
 * @returns {string}
 */
export function flatAt(url) {
  return readFileSync(url, 'utf8').replace(/\s+/g, ' ');
}

/**
 * A binary asset's bytes, read once here — the Tier 6.1 seam for the suites whose subject
 * IS a shipped binary (kit geometry containers, hashed outputs): the read lives in the
 * harness, the test names no source path.
 * @param {string|URL} url the asset's url or path
 * @returns {Buffer}
 */
export function bytesAt(url) {
  return readFileSync(url);
}

/** Rules of one sheet, in order: [{selectors: string[], decls: Map<prop, {value, important}>}]. */
export function parseSheet(text) {
  const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  let i = 0;
  const skipBlock = (from) => {
    let depth = 0;
    for (let j = from; j < css.length; j++) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}' && --depth === 0) return j + 1;
    }
    return css.length;
  };
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const head = css.slice(i, open).trim();
    if (head.startsWith('@')) {
      i = skipBlock(open);
      continue;
    }
    const close = css.indexOf('}', open);
    const body = css.slice(open + 1, close);
    const decls = new Map();
    for (const d of body.split(';')) {
      const c = d.indexOf(':');
      if (c < 0) continue;
      const prop = d.slice(0, c).trim();
      let value = d.slice(c + 1).trim();
      const important = /!important$/.test(value);
      if (important) value = value.replace(/\s*!important$/, '');
      decls.set(prop, { value, important });
    }
    rules.push({ selectors: splitTop(head), decls });
    i = close + 1;
  }
  return rules;
}

function splitTop(list) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of list) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** A compound selector against one node {tag, classes: Set, attrs}; null when it cannot apply. */
function matchCompound(node, sel) {
  let rest = sel;
  const nots = [];
  rest = rest.replace(/:not\(([^)]*)\)/g, (_, inner) => {
    nots.push(inner);
    return '';
  });
  if (/::|:(?!not)/.test(rest)) return false;
  const tag = rest.match(/^[a-zA-Z][\w-]*|^\*/);
  if (tag && tag[0] !== '*' && node.tag !== tag[0].toLowerCase()) return false;
  for (const c of rest.replace(/\[[^\]]*\]/g, '').matchAll(/\.([\w-]+)/g)) if (!node.classes.has(c[1])) return false;
  for (const a of rest.matchAll(/\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]/g)) {
    const v = node.attrs?.[a[1]];
    if (v === undefined || (a[2] !== undefined && v !== a[2])) return false;
  }
  for (const n of nots) if (matchCompound(node, n)) return false;
  return true;
}

/** Splits a complex selector into [compound, combinator] steps from the right. */
function steps(sel) {
  const parts = sel.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/);
  const out = [];
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i] === '>') continue;
    out.push({ compound: parts[i], child: parts[i - 1] === '>' });
  }
  return out;
}

/** Does `sel` match the last node of `chain` (root first)? */
function matches(chain, sel) {
  const s = steps(sel);
  const walk = (si, ni) => {
    if (si === s.length) return true;
    if (ni < 0) return false;
    if (si === 0) return matchCompound(chain[ni], s[0].compound) && walk(1, ni - 1);
    const viaChild = s[si - 1].child;
    if (viaChild) return matchCompound(chain[ni], s[si].compound) && walk(si + 1, ni - 1);
    for (let k = ni; k >= 0; k--) if (matchCompound(chain[k], s[si].compound) && walk(si + 1, k - 1)) return true;
    return false;
  };
  return walk(0, chain.length - 1);
}

function specificity(sel) {
  const noNot = sel.replace(/:not\(([^)]*)\)/g, ' $1 ');
  const ids = (noNot.match(/#[\w-]+/g) || []).length;
  const cls = (noNot.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) || []).length;
  const types = (noNot.replace(/\[[^\]]*\]/g, '').match(/(^|[\s>])[a-zA-Z][\w-]*/g) || []).length;
  return ids * 1e6 + cls * 1e3 + types;
}

const INHERITED = new Set(['visibility', 'color', 'font-family', 'font-size', 'font-weight', 'letter-spacing', 'line-height', 'text-transform']);
const INITIAL = { visibility: 'visible', 'z-index': 'auto', isolation: 'auto', position: 'static', opacity: '1' };

/**
 * The cascaded (then inherited) value of `prop` for the last node of `chain`.
 * @param {Array<{selectors: string[], decls: Map}>} rules the sheets' rules in load order
 * @param {Array<{tag?: string, classes: string[]|Set<string>, attrs?: object}>} chain root first
 * @param {string} prop
 */
export function computed(rules, chain, prop) {
  const nodes = chain.map((n) => ({ tag: (n.tag || 'div').toLowerCase(), classes: n.classes instanceof Set ? n.classes : new Set(n.classes), attrs: n.attrs || {} }));
  const valueAt = (depth) => {
    const sub = nodes.slice(0, depth + 1);
    let best = null;
    rules.forEach((rule, order) => {
      const d = rule.decls.get(prop);
      if (!d) return;
      for (const sel of rule.selectors) {
        if (!matches(sub, sel)) continue;
        const rank = [d.important ? 1 : 0, specificity(sel), order];
        if (!best || rank[0] > best.rank[0] || (rank[0] === best.rank[0] && (rank[1] > best.rank[1] || (rank[1] === best.rank[1] && rank[2] >= best.rank[2])))) best = { rank, value: d.value };
      }
    });
    if (best && best.value !== 'inherit') return best.value;
    if ((best && best.value === 'inherit') || INHERITED.has(prop)) return depth > 0 ? valueAt(depth - 1) : INITIAL[prop] ?? '';
    return INITIAL[prop] ?? '';
  };
  return valueAt(nodes.length - 1);
}
