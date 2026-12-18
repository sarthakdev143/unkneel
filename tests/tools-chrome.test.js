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
    assert.deepEqual(glArgs(), ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist']);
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

test('glChosen: only the exact software value counts; a typo or a bare flag is not "chosen"', () => {
  for (const value of ['', '1', 'gpu', 'swiftsader', 'SwiftShader', ' swiftshader']) {
    withEnv({ UNKNEEL_GL: value }, () => assert.equal(glChosen(), false, JSON.stringify(value)));
  }
  withEnv({ UNKNEEL_GL: undefined }, () => assert.equal(glChosen(), false));
  withEnv({ UNKNEEL_GL: 'swiftshader' }, () => assert.equal(glChosen(), true));
});

test('UNKNEEL_GL values: unset, empty, gpu and swiftshader are silent; a typo keeps the GPU flags and warns once', async () => {
  const errors = [];
  const realError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    // A fresh module instance, so the warn-once flag starts clear (Node caches by full URL, query included).
    const fresh = await import('../tools/lib/chrome.mjs?typo-warn');
    for (const value of [undefined, '', 'gpu']) {
      withEnv({ UNKNEEL_GL: value }, () => assert.deepEqual(fresh.glArgs(), ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'], JSON.stringify(value)));
    }
    withEnv({ UNKNEEL_GL: 'swiftshader' }, () => {
      assert.ok(fresh.glArgs().includes('--use-angle=swiftshader'));
    });
    assert.deepEqual(errors, [], 'recognized values warn about nothing');

    withEnv({ UNKNEEL_GL: 'swiftsader' }, () => {
      assert.deepEqual(fresh.glArgs(), ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'], 'a typo still draws on the GPU');
      fresh.glArgs();
      assert.equal(fresh.glChosen(), false, 'a typo is not the software choice');
    });
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /swiftsader/);
    assert.match(errors[0], /expected swiftshader/);
  } finally {
    console.error = realError;
  }
});
