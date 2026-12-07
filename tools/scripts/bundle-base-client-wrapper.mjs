#!/usr/bin/env node
/**
 * Ship the private `@getlarge/base-client-wrapper` inside an Ory client wrapper package.
 *
 * The base package is not published to npm. After the wrapper is built, this script copies
 * the compiled base package into `<project>/dist/vendor/base-client-wrapper` and rewrites
 * every `@getlarge/base-client-wrapper` specifier in the wrapper's emitted `.js` and `.d.ts`
 * files to a relative path pointing at that copy.
 *
 * Usage: node tools/scripts/bundle-base-client-wrapper.mjs <projectRoot>
 */
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const SPECIFIER = '@getlarge/base-client-wrapper';
const workspaceRoot = resolve(import.meta.dirname, '..', '..');
const projectRoot = process.argv[2];

if (!projectRoot) {
  console.error('Usage: bundle-base-client-wrapper.mjs <projectRoot>');
  process.exit(1);
}

const baseDist = join(workspaceRoot, 'packages', 'base-client-wrapper', 'dist');
const distDir = join(workspaceRoot, projectRoot, 'dist');
const vendorDir = join(distDir, 'vendor', 'base-client-wrapper');

for (const dir of [baseDist, distDir]) {
  if (!existsSync(dir)) {
    console.error(`Missing build output: ${relative(workspaceRoot, dir)}. Build it first.`);
    process.exit(1);
  }
}

rmSync(vendorDir, { recursive: true, force: true });
cpSync(baseDist, vendorDir, {
  recursive: true,
  filter: (src) => !src.endsWith('.tsbuildinfo'),
});

const emitted = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return path === vendorDir ? [] : emitted(path);
    }
    return /\.(js|d\.ts)$/.test(entry.name) ? [path] : [];
  });

const pattern = new RegExp(`(['"])${SPECIFIER.replace('/', '\\/')}\\1`, 'g');
let rewritten = 0;

for (const file of emitted(distDir)) {
  const source = readFileSync(file, 'utf8');
  let target = relative(dirname(file), vendorDir).split(sep).join('/');
  if (!target.startsWith('.')) {
    target = `./${target}`;
  }
  const output = source.replace(pattern, (_, quote) => `${quote}${target}/index${quote}`);
  if (output !== source) {
    writeFileSync(file, output);
    rewritten++;
  }
}

const leftovers = emitted(distDir).filter((file) => new RegExp(pattern.source).test(readFileSync(file, 'utf8')));
if (leftovers.length > 0) {
  console.error(`Unresolved ${SPECIFIER} imports:\n${leftovers.join('\n')}`);
  process.exit(1);
}

console.info(`Bundled ${SPECIFIER} into ${relative(workspaceRoot, vendorDir)} (${rewritten} files rewritten).`);
