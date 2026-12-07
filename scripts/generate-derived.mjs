#!/usr/bin/env node
// Check and refresh the generated manifests used by the Finance web build.
// The checks run concurrently and writes run in declaration order.
import { spawn, spawnSync } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NODE = process.execPath;
const TSX = [NODE, '--import', 'tsx'];
const MAX_PASSES = 3;
// The --check commands only read, so they run side by side. Four workers took
// the pre-push check from 6.5-7.1 s to about 2 s on an 18-core Mac; eight was
// no faster. Writes stay sequential because generators read each other's output.
const CHECK_CONCURRENCY = Math.max(1, Math.min(4, availableParallelism()));

// [name, command, optional write flag]. Each command also accepts --check.
export const STEPS = [
  ['bootstrap tier keys', [NODE, 'scripts/sync-bootstrap-tier-keys.mjs']],
  ['live video channels', [...TSX, 'scripts/sync-live-video-refresh-channels.mjs']],
];

function run([cmd, ...args], flag) {
  const result = spawnSync(cmd, flag ? [...args, flag] : args, { cwd: ROOT, encoding: 'utf8' });
  return { ok: result.status === 0, output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error?.message ?? ''}`.trim() };
}

function runAsync([cmd, ...args], flag) {
  return new Promise((done) => {
    let output = '';
    const child = spawn(cmd, flag ? [...args, flag] : args, { cwd: ROOT });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    // A command that cannot start emits 'error' and may never emit 'close'.
    let settled = false;
    const settle = (ok) => { if (!settled) { settled = true; done({ ok, output: output.trim() }); } };
    child.on('error', (error) => { output += error.message; settle(false); });
    child.on('close', (status) => settle(status === 0));
  });
}

// Runs each step's --check with at most `concurrency` at once. Returns the stale
// steps, with their output, in the order STEPS declares them.
export async function checkSteps(steps, { concurrency = CHECK_CONCURRENCY, runner = (command) => runAsync(command, '--check') } = {}) {
  const results = new Array(steps.length);
  let next = 0;
  const worker = async () => {
    while (next < steps.length) {
      const index = next++;
      results[index] = await runner(steps[index][1]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, steps.length) }, worker));
  return steps.flatMap(([name, command, writeFlag], index) => (
    results[index].ok ? [] : [[name, command, writeFlag, results[index].output]]
  ));
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  // The product config has no --check; it is cheap and deterministic, so the
  // write mode always runs it (the pre-push pro-test gate checks it).
  if (!checkOnly) {
    const config = run([...TSX, 'scripts/generate-product-config.mjs']);
    if (!config.ok) {
      console.error(`generate: product config failed:\n${config.output}`);
      return 1;
    }
  }
  const regenerated = new Set();
  for (let pass = 0; ; pass++) {
    const stale = await checkSteps(STEPS);
    if (stale.length === 0) {
      console.log(regenerated.size ? `generate: regenerated ${[...regenerated].join(', ')}` : 'generate: all derived files are current');
      return 0;
    }
    if (checkOnly) {
      for (const [name, , , output] of stale) console.error(`generate: ${name} is stale:\n${output}\n`);
      console.error('Run `npm run generate` and commit the result.');
      return 1;
    }
    if (pass === MAX_PASSES) {
      console.error(`generate: still stale after ${MAX_PASSES} passes: ${stale.map(([name]) => name).join(', ')}`);
      return 1;
    }
    for (const [name, command, writeFlag] of stale) {
      const result = run(command, writeFlag);
      if (!result.ok) {
        console.error(`generate: ${name} failed:\n${result.output}`);
        return 1;
      }
      regenerated.add(name);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main();
