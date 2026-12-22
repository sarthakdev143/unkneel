// Pins the §18.10 transition census: HUD and shell motion stays on paint/composite properties
// (AGENTS rule 4) — no `transition: all` and no transition on a layout property.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const sheetsIn = (dir) => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? sheetsIn(join(dir, e.name)) : e.name.endsWith('.css') ? [join(dir, e.name)] : []);

const LAYOUT = new Set(['width', 'height', 'margin', 'padding', 'top', 'left', 'right', 'bottom', 'inset', 'font-size', 'line-height', 'border-width', 'gap']);
const isLayout = (prop) => LAYOUT.has(prop) || /^(?:min-|max-|margin|padding|inset|flex|grid)/.test(prop);

// Split a comma list without splitting commas inside functions like cubic-bezier(...).
function parts(value) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of value) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

test('HUD and shell transitions never use `all` or a layout property', (t) => {
  const files = [...sheetsIn('client/src/ui'), ...sheetsIn('shared/ui')];
  const violations = [];
  let declarations = 0, entries = 0;
  for (const file of files) {
    const css = readFileSync(join(root, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/(?:^|[;{\s])(transition[\w-]*)\s*:\s*([^;}]+)/g)) {
      declarations++;
      const name = m[1].toLowerCase();
      if (name !== 'transition' && name !== 'transition-property') continue;
      for (const part of parts(m[2])) {
        entries++;
        for (const raw of part.trim().split(/\s+/)) {
          const token = raw.replace(/^!?important$/i, '').toLowerCase();
          if (!token) continue;
          if (token === 'all' || isLayout(token)) {
            violations.push(`${file}: ${name}: ${m[2].trim().replace(/\s+/g, ' ')}`);
          }
        }
      }
    }
  }
  assert.ok(files.length > 0 && declarations > 0, 'the census read the UI sheets');
  t.diagnostic(`census: ${files.length} sheets, ${declarations} transition declarations, ${entries} transition property entries, ${violations.length} violations`);
  assert.deepEqual(violations, [], `layout/all transitions: ${violations.join('; ')}`);
});
