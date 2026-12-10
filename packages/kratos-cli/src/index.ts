#!/usr/bin/env node
import { CommandFactory } from 'nest-commander';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { AppModule } from './app/app.module';

const { version } = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { version: string };

async function bootstrap(): Promise<void> {
  await CommandFactory.run(AppModule, {
    logger: process.env['DEBUG:KRATOS_CLI'] ? ['log', 'error', 'warn', 'debug', 'verbose'] : ['error', 'warn'],
    enablePositionalOptions: true,
    enablePassThroughOptions: true,
    cliName: '@getlarge/kratos-cli',
    version,
    usePlugins: true,
  });
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
