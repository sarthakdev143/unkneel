import fs from 'node:fs';
const before = JSON.parse(fs.readFileSync('C:/Users/umesh/AppData/Local/Temp/opencode/reload-golden-before.json', 'utf8'));
const after = JSON.parse(fs.readFileSync('tests/support/reload-identity.golden.json', 'utf8'));
function walk(a, b, path, out) {
  if (JSON.stringify(a) === JSON.stringify(b)) return;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) { out.push(path); return; }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[k], b[k], path ? `${path}.${k}` : k, out);
}
const out = [];
walk(before, after, '', out);
const roots = [...new Set(out.map((p) => p.split('.')[0] + '.' + (p.split('.')[1] || '')))];
console.log('changed leaves:', out.length);
console.log(roots.join('\n'));
console.log('sample:', out.slice(0, 8).join(', '));
