#!/usr/bin/env node
import { main } from '../src/cli.js';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 18 || (major === 18 && minor < 15)) {
  console.error(`devsweep needs Node.js 18.15 or later. You have ${process.versions.node}.`);
  process.exit(1);
}

main(process.argv.slice(2)).then(
  (code) => (process.exitCode = code),
  (error) => {
    console.error(`devsweep: ${error.stack || error.message}`);
    process.exit(1);
  },
);
