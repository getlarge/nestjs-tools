import 'reflect-metadata';

import FastifyMultipart from '@fastify/multipart';
import { OryOAuth2Module, OryOAuth2Service } from '@getlarge/hydra-client-wrapper';
import {
  OryPermissionsModule,
  OryPermissionsService,
  OryRelationshipsModule,
  OryRelationshipsService,
} from '@getlarge/keto-client-wrapper';
import { parseRelationTuple } from '@getlarge/keto-relations-parser';
import {
  OryFrontendModule,
  OryFrontendService,
  OryIdentitiesModule,
  OryIdentitiesService,
} from '@getlarge/kratos-client-wrapper';
import { AmqpClient, AmqpServer } from '@getlarge/nestjs-tools-amqp-transport';
import { AsyncLocalStorageModule, AsyncLocalStorageService } from '@getlarge/nestjs-tools-async-local-storage';
import { ClusterService } from '@getlarge/nestjs-tools-cluster';
import {
  FileInterceptor,
  MemoryStorage,
  type MemoryStorageFile,
  UploadedFile,
} from '@getlarge/nestjs-tools-fastify-upload';
import { FileStorageModule, FileStorageService, StorageType } from '@getlarge/nestjs-tools-file-storage';
import { LockModule, LockService } from '@getlarge/nestjs-tools-lock';
import { TypedEventEmitter } from '@getlarge/typed-event-emitter';
import { Controller, Get, Module, Post, UseInterceptors } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MessagePattern } from '@nestjs/microservices';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { firstValueFrom } from 'rxjs';

/**
 * Smoke test run by tools/nestjs-compat/run.mjs: a consumer app that installs the packed packages
 * next to one NestJS major and exercises each package through a real Nest application.
 */
const amqpOptions = {
  urls: [process.env['BROKER_URL'] ?? 'amqp://guest:guest@127.0.0.1:5672'],
  queue: `nest-compat-${process.pid}`,
  queueOptions: { durable: true, autoDelete: true },
};

@Controller()
class AmqpController {
  @MessagePattern('double')
  double(value: number) {
    return value * 2;
  }
}

@Module({ controllers: [AmqpController] })
class AmqpModule {}

const storagePath = mkdtempSync(join(tmpdir(), 'nest-compat-'));

@Controller()
class AppController {
  constructor(
    private readonly als: AsyncLocalStorageService,
    private readonly files: FileStorageService,
    private readonly lock: LockService,
  ) {}

  @Get('context')
  context() {
    return this.als.requestContext;
  }

  @Get('file')
  async file() {
    await this.files.uploadFile({ filePath: 'hello.txt', content: 'hello' });
    return { content: (await this.files.downloadFile({ filePath: 'hello.txt' })).toString() };
  }

  @Get('lock')
  async locked() {
    return this.lock.optimistic('compat', 5000, async () => ({ locked: true }));
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { storage: new MemoryStorage() }))
  upload(@UploadedFile() file: MemoryStorageFile) {
    return { name: file.originalFilename, size: file.size };
  }
}

@Module({
  imports: [
    AsyncLocalStorageModule.forRoot({
      isGlobal: true,
      useGuard: true,
      requestContextFactory: (ctx) => ({ path: ctx.switchToHttp().getRequest().url }),
    }),
    FileStorageModule.forRoot(StorageType.FS, { [StorageType.FS]: { setup: { storagePath, maxPayloadSize: 1 } } }),
    LockModule.forRoot({
      redis: { host: process.env['REDIS_HOST'] ?? '127.0.0.1', port: Number(process.env['REDIS_PORT'] ?? 6379) },
    }),
    OryRelationshipsModule.forRoot({ basePath: 'http://localhost:4467', accessToken: 'token' }),
    OryPermissionsModule.forRoot({ basePath: 'http://localhost:4466' }),
    OryIdentitiesModule.forRoot({ basePath: 'http://localhost:4434', accessToken: 'token' }),
    OryFrontendModule.forRoot({ basePath: 'http://localhost:4433' }),
    OryOAuth2Module.forRoot({ basePath: 'http://localhost:4445', accessToken: 'token' }),
  ],
  controllers: [AppController],
})
class AppModule {}

function check(name: string, ok: unknown, detail?: unknown): void {
  if (!ok) {
    throw new Error(`${name} failed: ${JSON.stringify(detail)}`);
  }
  console.info(`  ok ${name}`);
}

async function checkHttp(app: NestFastifyApplication): Promise<void> {
  const fastify = app.getHttpAdapter().getInstance();
  const ctx = await fastify.inject({ method: 'GET', url: '/context' });
  check('async-local-storage request context', ctx.json().path === '/context', ctx.body);

  const file = await fastify.inject({ method: 'GET', url: '/file' });
  check('file-storage FS round trip', file.json().content === 'hello', file.body);

  const lock = await fastify.inject({ method: 'GET', url: '/lock' });
  check('lock with redis', lock.json().locked === true, lock.body);

  const boundary = 'compatboundary';
  const payload = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nabc\r\n--${boundary}--\r\n`;
  const upload = await fastify.inject({
    method: 'POST',
    url: '/upload',
    payload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
  check('fastify-upload single file', upload.json().name === 'a.txt' && upload.json().size === 3, upload.body);
}

async function main(): Promise<void> {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), { logger: false });
  await app.register(FastifyMultipart as never);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  for (const service of [
    OryRelationshipsService,
    OryPermissionsService,
    OryIdentitiesService,
    OryFrontendService,
    OryOAuth2Service,
  ]) {
    check(`resolve ${service.name}`, app.get(service));
  }

  await checkHttp(app);

  // AMQP-START
  const microservice = await NestFactory.createMicroservice(AmqpModule, {
    strategy: new AmqpServer(amqpOptions),
    logger: false,
  });
  await microservice.listen();
  const client = new AmqpClient(amqpOptions);
  await client.connect();
  const doubled = await firstValueFrom(client.send<number, number>('double', 21));
  check('amqp-transport request/response via RabbitMQ', doubled === 42, doubled);
  await client.close();
  await microservice.close();
  // AMQP-END
  check('cluster + typed-event-emitter', ClusterService && new TypedEventEmitter());
  check('keto-relations-parser', parseRelationTuple('ns:obj#rel@subject').hasValue());

  await app.close();
  console.info('ALL OK');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
