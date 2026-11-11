#!/usr/bin/env node
// Development runner: the game server and the Vite dev server side by side.
//
//   node tools/dev.mjs            (npm run dev)
//   PORT=3101 VITE_PORT=5201 node tools/dev.mjs
//
// PORT is the game server (default 3000), VITE_PORT the dev server (default
// 5173). Vite proxies /ws to PORT (vite.config.js). Signals are forwarded and
// when either process exits the other one is stopped too, so nothing is left
// listening on a port.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const port = String(process.env.PORT || 3000);
const vitePort = String(process.env.VITE_PORT || 5173);
const env = { ...process.env, PORT: port, VITE_PORT: vitePort };
// Run Vite's own CLI with this Node binary: no shell, no npx lookup, clean signals.
const viteCli = resolve(dirname(require.resolve('vite/package.json')), 'bin/vite.js');

/** @type {Array<{name: string, child: import('node:child_process').ChildProcess}>} */
const children = [];
let stopping = false;
let exitCode = 0;

function prefix(name, stream, target) {
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    // The server already tags its own lines; do not tag them twice.
    for (const line of lines) target.write(line.startsWith(`[${name}]`) ? `${line}\n` : `[${name}] ${line}\n`);
  });
  stream.on('end', () => {
    if (rest) target.write(`[${name}] ${rest}\n`);
  });
}

function stop(signal = 'SIGTERM') {
  if (stopping) return;
  stopping = true;
  for (const { child } of children) if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  // A child that ignores the signal must not keep the ports.
  setTimeout(() => {
    for (const { child } of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }, 3000).unref();
}

function start(name, args) {
  const child = spawn(process.execPath, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  prefix(name, child.stdout, process.stdout);
  prefix(name, child.stderr, process.stderr);
  child.on('error', (err) => {
    console.error(`[dev] could not start ${name}: ${err.message}`);
    exitCode = 1;
    stop();
  });
  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.error(`[dev] ${name} exited (${signal || `code ${code}`}); stopping the other process`);
      exitCode = code || 1;
      stop();
    }
    if (children.every((c) => c.child.exitCode !== null || c.child.signalCode !== null)) process.exit(exitCode);
  });
  children.push({ name, child });
}

console.log(`[dev] game server on http://localhost:${port}   client (hot reload) on http://localhost:${vitePort}`);
start('server', ['server/index.js']);
start('vite', [viteCli, '--port', vitePort, '--strictPort']);

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop(signal === 'SIGHUP' ? 'SIGTERM' : signal));
