// The licence page (CONTRACT 9.12): the build's licence-pages plugin writes licenses/index.html
// linking every file LICENSES names, and copies the licence beside its source to licenses/<file>.
// A text already in client/public/licenses/ (Phosphor's) is left to Vite's public-dir copy instead,
// so a deleted one used to stay a green build whose shipped page linked a 404. Every linked
// licence must be on disk in the repo, and the plugin must refuse a build when one is missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LICENSES, licencePage } from '../client/src/ui/shell/licenses.js';
import { licencePages } from '../vite.config.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PUBLIC_COPY = (l) => l.source.startsWith('client/public/licenses/');

test('licences: every licence the page links is on disk in the repo', () => {
  const page = licencePage('UNKNEEL');
  for (const l of LICENSES) {
    assert.ok(existsSync(join(ROOT, l.source)), `${l.file} (${l.source}) exists`);
    assert.ok(page.includes(`href="${l.file}"`), `${l.file} is linked from the page`);
  }
});

test('licences: the page says Licences, the word the Settings line that opens it uses (CRITIQUE 1.25)', () => {
  const page = licencePage('UNKNEEL');
  assert.match(page, /<title>UNKNEEL Licences<\/title>/, 'the tab matches the button');
  assert.match(page, /<h1>UNKNEEL: Open-source Licences<\/h1>/, 'the heading matches the button too, not a lowercase "licences"');
});

test('licences: the build plugin fails on a missing linked licence, the public-directory copy included', () => {
  const root = mkdtempSync(join(tmpdir(), 'unkneel-licences-'));
  const recorder = () => {
    const emitted = [];
    return { emitted, emitFile(f) { emitted.push(f.fileName); } };
  };
  const put = (rel) => {
    const file = join(root, ...rel.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'licence text');
  };
  try {
    for (const l of LICENSES) put(l.source);
    const ok = recorder();
    licencePages(root).generateBundle.call(ok);
    assert.deepEqual(ok.emitted.sort(), ['licenses/index.html', ...LICENSES.filter((l) => !PUBLIC_COPY(l)).map((l) => `licenses/${l.file}`)].sort(), 'the public-dir copy is left to Vite; the rest are emitted');

    // The hole: the public-dir licence (phosphor.txt) is neither read nor emitted here, so losing it
    // left the build green and the page's link 404. The plugin must fail the build instead.
    const publicLicence = LICENSES.find(PUBLIC_COPY);
    assert.ok(publicLicence, 'a public-directory licence is listed');
    rmSync(join(root, ...publicLicence.source.split('/')));
    const missing = recorder();
    assert.throws(() => licencePages(root).generateBundle.call(missing), new RegExp(publicLicence.source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'a missing public-dir licence fails the build');
    assert.deepEqual(missing.emitted, [], 'nothing emitted when a linked licence is missing');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
