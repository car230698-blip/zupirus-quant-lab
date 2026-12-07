#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const minimumVersion = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim();
const minimumMajor = Number(minimumVersion);
const major = Number(process.versions.node.split('.')[0]);
const { values } = parseArgs({
  options: {
    json: { type: 'boolean' },
    'warn-only': { type: 'boolean' },
    scope: { type: 'string', default: 'web' },
  },
});

if (values.scope !== 'web' && values.scope !== 'all') {
  console.error(`::error::build prereqs: unknown scope "${values.scope}" for the web build.`);
  process.exit(2);
}

const ok = major >= minimumMajor;
if (values.json) {
  console.log(JSON.stringify({
    scope: 'web',
    results: [{ id: 'node', ok, status: ok ? 'present' : 'missing', package: null }],
  }, null, 2));
} else if (ok) {
  console.log(`build prereqs OK (web): Node.js ${process.versions.node}`);
} else {
  console.error(`Build requires Node.js ${minimumVersion} or newer. Found ${process.versions.node}.`);
  console.error('Install the version in .nvmrc with nvm, then run nvm use.');
}

process.exitCode = ok || values['warn-only'] ? 0 : 1;
