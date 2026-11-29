// tools/lib/chrome.mjs: the Chrome the browser tools drive and its WebGL flags. Unset, it is what the tools
// always used on the owner's laptop (the system Chrome, ANGLE on D3D11); CI sets CHROME and
// UNKNEEL_GL=swiftshader (a Linux runner with no GPU: .github/workflows/ci.yml, the browser job).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromePath, glArgs, glChosen } from '../tools/lib/chrome.mjs';

/** Runs `fn` with these environment variables (undefined: unset), then puts them back. */
function withEnv(vars, fn) {
  const was = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const put = (v) => {
    for (const [k, x] of Object.entries(v)) {
      if (x === undefined) delete process.env[k];
      else process.env[k] = x;
    }
  };
  put(vars);
  try {
    return fn();
  } finally {
    put(was);
  }
}

test('unset: the GPU through ANGLE D3D11, and the system Chrome on Windows (the tools as they were)', () => {
  withEnv({ CHROME: undefined, UNKNEEL_GL: undefined }, () => {
    assert.deepEqual(glArgs(), ['--use-angle=d3d11', '--enable-gpu']);
    assert.equal(glChosen(), false);
    assert.equal(chromePath(), process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
    assert.equal(chromePath('/fallback/chrome'), '/fallback/chrome');
  });
});

test('CI: CHROME names the executable and UNKNEEL_GL=swiftshader draws WebGL in software', () => {
  withEnv({ CHROME: '/usr/bin/google-chrome', UNKNEEL_GL: 'swiftshader' }, () => {
    assert.equal(chromePath(), '/usr/bin/google-chrome');
    assert.equal(chromePath('/fallback/chrome'), '/usr/bin/google-chrome');
    const flags = glArgs();
    assert.ok(flags.includes('--use-angle=swiftshader') && flags.includes('--enable-unsafe-swiftshader'), flags.join(' '));
    assert.ok(!flags.includes('--use-angle=d3d11'), flags.join(' '));
    assert.equal(glChosen(), true);
  });
});
