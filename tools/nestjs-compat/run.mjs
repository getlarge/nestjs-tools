#!/usr/bin/env node
/**
 * Installs the packed packages into a fresh consumer project that depends on one NestJS major,
 * compiles tools/nestjs-compat/app/main.ts the way a user project would (CommonJS or ESM), runs it,
 * and checks that the keto and kratos CLIs start.
 *
 * Usage: node tools/nestjs-compat/run.mjs --nest <10|11|12> --module <cjs|esm> --tarballs <dir> [--work <dir>]
 * The app needs Redis (REDIS_HOST, REDIS_PORT) and, from NestJS 11, RabbitMQ (BROKER_URL).
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    nest: { type: 'string' },
    module: { type: 'string', default: 'cjs' },
    tarballs: { type: 'string' },
    work: { type: 'string' },
  },
});

const nest = values.nest;
const moduleKind = values.module;
if (!['10', '11', '12'].includes(nest ?? '') || !['cjs', 'esm'].includes(moduleKind ?? '') || !values.tarballs) {
  console.error('Usage: run.mjs --nest <10|11|12> --module <cjs|esm> --tarballs <dir> [--work <dir>]');
  process.exit(2);
}

// Versions of the NestJS ecosystem packages that go with each NestJS major.
const ecosystem = {
  10: { axios: '^3', config: '^3', multipart: '^8' },
  11: { axios: '^4', config: '^4', multipart: '^9' },
  12: { axios: '^12', config: '^12', multipart: '^10' },
}[nest];

// amqp-transport supports NestJS 11 and later.
const withAmqp = nest !== '10';

const appSource = join(dirname(fileURLToPath(import.meta.url)), 'app', 'main.ts');
const tarballDir = resolve(values.tarballs);
const workDir = resolve(values.work ?? join(tmpdir(), `nestjs-compat-${nest}-${moduleKind}`));

rmSync(workDir, { recursive: true, force: true });
mkdirSync(join(workDir, 'src'), { recursive: true });
cpSync(appSource, join(workDir, 'src', 'main.ts'));

let app = readFileSync(join(workDir, 'src', 'main.ts'), 'utf8');
if (!withAmqp) {
  app = app
    .replace(/^import .*@getlarge\/nestjs-tools-amqp-transport.*\n/m, '')
    .replace(/^\s*\/\/ AMQP-START[\s\S]*?\/\/ AMQP-END\n/m, '');
}
writeFileSync(join(workDir, 'src', 'main.ts'), app);

const dependencies = {};
const overrides = {};
for (const file of readdirSync(tarballDir).filter((name) => name.endsWith('.tgz'))) {
  const manifest = JSON.parse(
    execFileSync('tar', ['-xOzf', join(tarballDir, file), 'package/package.json'], { encoding: 'utf8' }),
  );
  if (!withAmqp && manifest.name === '@getlarge/nestjs-tools-amqp-transport') continue;
  dependencies[manifest.name] = `file:${join(tarballDir, file)}`;
  // Packages that depend on each other (e.g. keto-cli -> keto-client-wrapper) must use the packed copy too.
  overrides[manifest.name] = `$${manifest.name}`;
}
if (nest === '10') {
  // nest-commander >= 3.20 depends on @golevelup/nestjs-discovery >= 5, which requires NestJS 11.
  overrides['nest-commander'] = '3.19.0';
}

Object.assign(dependencies, {
  '@nestjs/common': `^${nest}`,
  '@nestjs/core': `^${nest}`,
  '@nestjs/microservices': `^${nest}`,
  '@nestjs/platform-fastify': `^${nest}`,
  '@nestjs/axios': ecosystem.axios,
  '@nestjs/config': ecosystem.config,
  '@fastify/multipart': ecosystem.multipart,
  '@ory/client': '^1',
  axios: '^1',
  'reflect-metadata': '^0.2',
  rxjs: '^7',
  typescript: '~5.9',
  '@types/node': '^22',
});

const esm = moduleKind === 'esm';
writeFileSync(
  join(workDir, 'package.json'),
  JSON.stringify(
    {
      name: `nestjs-compat-${nest}-${moduleKind}`,
      private: true,
      type: esm ? 'module' : 'commonjs',
      dependencies,
      overrides,
    },
    null,
    2,
  ),
);
writeFileSync(
  join(workDir, 'tsconfig.json'),
  JSON.stringify(
    {
      compilerOptions: {
        target: 'es2022',
        module: esm ? 'nodenext' : 'commonjs',
        moduleResolution: esm ? 'nodenext' : 'node10',
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        strict: true,
        skipLibCheck: true,
        esModuleInterop: true,
        outDir: 'dist',
        types: ['node'],
      },
      include: ['src'],
    },
    null,
    2,
  ),
);

const run = (command, args) => execFileSync(command, args, { cwd: workDir, stdio: 'inherit' });

run('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error']);
run('npx', ['tsc', '-p', '.']);
const nestVersion = JSON.parse(readFileSync(join(workDir, 'node_modules/@nestjs/core/package.json'), 'utf8')).version;
console.log(`NestJS ${nestVersion} (${moduleKind}) on Node ${process.version}`);
run(process.execPath, ['dist/main.js']);

for (const cli of ['keto-cli', 'kratos-cli']) {
  const output = execFileSync(process.execPath, [`node_modules/@getlarge/${cli}/dist/index.js`, '--help'], {
    cwd: workDir,
    encoding: 'utf8',
  });
  if (!output.includes('Usage')) {
    throw new Error(`${cli} --help did not print its usage:\n${output}`);
  }
  console.log(`  ok ${cli} --help`);
}
