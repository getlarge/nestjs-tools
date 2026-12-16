# File-storage

[![npm][npm-image]][npm-url]

[npm-image]: https://img.shields.io/npm/v/@getlarge/nestjs-tools-file-storage.svg?style=flat
[npm-url]: https://npmjs.org/package/@getlarge/nestjs-tools-file-storage

This module provide a unified API to store files in different storage providers.

Supoorted backends:

- [Node FileSystem](./src/lib/file-storage-fs.class.ts)
- [AWS S3](./src/lib/file-storage-s3.class.ts)
- [Google Cloud Storage](./src/lib/file-storage-google.class.ts)

## Installation

```bash
npm install --save @getlarge/nestjs-tools-file-storage
```

The Google backend requires `@google-cloud/storage` 9.x (Node.js 22 or newer).
Version 9 uses Gaxios instead of `teeny-request`. Custom Google SDK integrations
must account for its Web `Headers` responses, `GaxiosError` errors, and Gaxios
request interceptor format. See the
[Google SDK migration guide](https://github.com/googleapis/google-cloud-node/blob/main/handwritten/storage/MIGRATION.md).

## Example

```ts
// module.ts
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { FileStorageLocal, FileStorageModule, FileStorageS3 } from '@getlarge/nestjs-tools-file-storage';

import { AppService } from './env';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    FileStorageModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const environment = configService.get('NODE_ENV', { infer: true });
        if (environment === 'development') {
          const setup = {
            storagePath: configService.get('STORAGE_PATH'),
            maxPayloadSize: configService.get('MAX_PAYLOAD_SIZE'),
          };
          return new FileStorageLocal(setup);
        }
        const setup = {
          maxPayloadSize: configService.get('MAX_PAYLOAD_SIZE'),
          bucket: configService.get('AWS_S3_BUCKET'),
          region: configService.get('AWS_S3_REGION'),
          credentials: {
            accessKeyId: configService.get('AWS_S3_ACCESS_KEY_ID'),
            secretAccessKey: configService.get('AWS_S3_SECRET_ACCESS_KEY'),
          },
        };
        return new FileStorageS3(setup);
      },
    }),
  ],
  providers: [AppService],
})
export class AppModule {}
```

```ts
// service.ts
import { FileStorageService } from '@getlarge/nestjs-tools-file-storage';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class AppService {
  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(FileStorageService)
    private readonly fileStorageService: FileStorageService,
  ) {}

  getFile(filePath: string): Promise<Buffer> {
    return this.fileStorage.downloadFile({ filePath });
  }

  setFile(filePath: string, content: string): Promise<void> {
    return this.fileStorage.uploadFile({
      filePath,
      content,
    });
  }

  deleteFile(filePath: string): Promise<void> {
    return this.fileStorage.deleteFile({ filePath });
  }
}
```

## Cancellation and timeouts

Every file and directory operation accepts an optional top-level `signal`, for
filesystem, S3, and Google Cloud Storage backends. There is no default operation
timeout. Callers can set a deadline with a fresh signal for each operation:

```ts
const content = await storage.downloadFile({
  filePath: 'report.pdf',
  signal: AbortSignal.timeout(30_000),
});
```

Combine a caller's cancellation signal with a timeout when both are needed:

```ts
const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
const upload = await storage.uploadStream({ filePath: 'report.pdf', signal });
await pipeline(source, upload);
```

Import `pipeline` from `node:stream/promises`. The signal stays attached for the
transfer, including the wait for the storage provider to acknowledge an upload.
Aborted operations reject; methods returning booleans do not turn cancellation
into `false`. Returned streams are destroyed on cancellation.

Cancellation does not roll back completed work. Filesystem operations without
native cancellation and Google SDK requests may continue after the public
operation rejects. In particular, destroying a Google SDK stream does not
guarantee closure of its HTTP request. A cancelled move or recursive deletion
can therefore leave partial changes. S3 cancellation aborts in-flight upload
requests and permits multipart cleanup to run separately; cleanup can still fail.
Use a bucket lifecycle rule for incomplete multipart uploads as a fallback.

## Upload completion

`uploadStream` returns a `Writable` with a `completion: Promise<void>` property on
all backends. S3 also waits for remote completion before the writable finishes,
so `pipeline` rejects on a failed upload even for small inputs. When writing
manually, await `completion`:

```ts
const upload = await storage.uploadStream({
  filePath: 'hello.txt',
  signal: AbortSignal.timeout(30_000),
});
upload.end('hello');
await upload.completion;
```

The existing `done(error?)` event remains supported. Attach event listeners
before writing to avoid missing completion.

## S3 client configuration

Per-operation `options` contain S3 request parameters such as `ContentType` and
`Metadata`. Configure the client separately with `setup.clientOptions`:

```ts
const storage = new FileStorageS3({
  bucket: 'uploads',
  region: 'eu-central-1',
  maxPayloadSize: 100,
  clientOptions: {
    maxAttempts: 2,
    requestHandler: {
      connectionTimeout: 5_000,
      requestTimeout: 30_000,
      throwOnRequestTimeout: true,
    },
  },
});
```

These are AWS SDK transport settings, separate from a caller's overall deadline.
Timeout behavior depends on the installed AWS SDK version. Explicit setup fields
such as `region`, `endpoint`, and `credentials` take precedence over corresponding
`clientOptions`. The existing `factory` hook can still provide a custom S3 client.

## Google client configuration

Google setup also accepts typed `clientOptions`, forwarded to `new Storage()`:

```ts
const storage = new FileStorageGoogle({
  bucketName: 'uploads',
  projectId: 'my-project',
  maxPayloadSize: 100,
  clientOptions: {
    retryOptions: { maxRetries: 2 },
    // credentials, apiEndpoint, authClient, interceptors_, and other
    // Google StorageOptions are supported here.
  },
});
```

Explicit `projectId` and `keyFilename` setup fields take precedence over their
`clientOptions` counterparts. Existing setup fields and custom factories continue
to work. Client settings apply to all operations on that storage instance;
individual calls keep their existing backend-specific `options` and `signal`.
The filesystem backend has no SDK client; use its existing operation `options`.

## Deleting several files

Use `deleteMany` for an explicit list of paths:

```ts
const result = await storage.deleteMany({
  filePaths: ['images/a.png', 'images/b.png'],
  request,
  signal: AbortSignal.timeout(10_000),
});

// Original input paths, including files that were already absent.
console.info(result.deleted);
for (const failure of result.failed) {
  console.error(failure.filePath, failure.scope, failure.error);
}
```

Repeated input paths are processed once. Each path goes through the configured
`filePath` resolver with `MethodTypes.DELETE` and the supplied request context.
Empty input produces `{ deleted: [], failed: [] }` without storage requests.
An already cancelled signal rejects even for empty input.

| Provider     | Execution                                                                     | Options                                                                  |
| ------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| S3           | Sequential batches of up to 1,000 keys using `DeleteObjects`, without listing | `DeleteObjectsCommandInput` options except `Bucket` and `Delete`         |
| Google Cloud | Sequential multipart JSON API batches of up to 100 deletes                    | `generation`, `userProject`, and generation/metageneration preconditions |
| Filesystem   | Up to 16 concurrent unlink operations                                         | None                                                                     |

Missing files count as successful deletes for every provider. Per-file failures
(including path resolver errors) have `scope: 'file'`. Request failures and
malformed or incomplete responses have `scope: 'batch'`, because those outcomes
may be uncertain: a provider might have deleted files before the connection
failed. Later batches still run after failures. These failures are returned in
`failed`; they do not reject the call. S3 errors retain the SDK's `Code` and
`Message`; Google per-file errors expose `code` (HTTP status) and `details`.

Cancellation rejects with the signal's reason and stops scheduling new work.
Completed deletes cannot be rolled back, and in-flight work may still complete.
A rejected cancellation does not return a partial result. S3 and Google forward
the signal to their HTTP transports; filesystem cancellation cannot undo an
unlink already issued.

Google batching uses the configured v9 SDK transport, including its endpoint,
authentication, and client interceptors. The multipart payload must be smaller
than 10 MB; an oversized batch is reported as a batch failure without sending it.
Whole Google batches are not automatically retried, so precondition failures
and uncertain outcomes stay visible. Review failed items before retrying them.
Google still counts and bills each enclosed delete as an individual operation.
S3 keeps the configured SDK retry policy. On versioned buckets, deletion follows
each provider's normal current-object behavior; this method does not purge all
historical versions.

See [S3 multi-object deletion](https://docs.aws.amazon.com/AmazonS3/latest/API/API_DeleteObjects.html)
and [Google batch requests](https://docs.cloud.google.com/storage/docs/batch).

## Testing

The `*.e2e.spec.ts` suites use the real cloud SDKs with local HTTP endpoints and
require no cloud credentials. The cancellation suite also exercises filesystem
streams and the shared cancellation contract.

Google HTTP tests run the SDK in a native Node subprocess so Gaxios can load its
ESM transport without Jest VM workarounds. They still use the real SDK and local
HTTP connections; no fetch implementation is mocked.

The live Google suite uses the same native runtime via `node:test` and inherits
CI's credentials and prefix. Jest requires all 13 cloud cases to pass; a failed
or timed-out child process fails the suite.

To run the tests, you need to have a `.env.test` file in the root of the project following the structure of the `.env.test.sample` file.
You should also authenticate to external services.

### AWS

I highly recommend configuring the [AWS Identity Center](https://docs.aws.amazon.com/singlesignon/latest/userguide/quick-start-default-idc.html) to manage your AWS credentials for development.

> **Note:**
> You can use the `aws` CLI to authenticate, find more information [here](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html/).

Once authenticated:

- set the `AWS_PROFILE` environment variable to the profile you want to use
- or set the `AWS_S3_ACCESS_KEY_ID` and `AWS_S3_SECRET_ACCESS_KEY` environment variables.

### Google Cloud

The recommended approach is to setup [Application Default Credentials](https://cloud.google.com/docs/authentication/provide-credentials-adc#local-dev).

> **Note:**
> You can use the `gcloud` CLI to authenticate, more information [here](https://cloud.google.com/sdk/gcloud/reference/auth/application-default/login).

## Troubleshooting

If, after upgrading, you get the following error:

```sh
/usr/local/bin/node[57897]: ../src/node_http_parser.cc:517:static void node::(anonymous namespace)::Parser::Execute(const FunctionCallbackInfo<v8::Value> &): Assertion `parser->current_buffer_.IsEmpty()' failed.
```

You need to update to node v18.6 or higher. This is due to an issue with the node `http` module.
More information can be found [here](https://github.com/nodejs/node/issues/39671) and [here](https://github.com/aws/aws-sdk-js-v3/issues/2843).

## Integration testing

See [TESTING.md](./TESTING.md) for the pinned local storage emulators, shared provider contract, and CI integration.
