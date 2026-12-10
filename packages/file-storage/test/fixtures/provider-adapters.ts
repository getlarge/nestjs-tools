import { Test } from '@nestjs/testing';
import { PassThroughClient } from 'google-auth-library';
import { randomUUID } from 'node:crypto';

import { FileStorageGoogle, FileStorageModule, FileStorageS3, FileStorageService } from '../../src';
import { emulatorEnv } from './emulator-config.cjs';

function configuration() {
  const live = process.env['STORAGE_TEST_MODE'] === 'live';
  if (!live) {
    for (const [key, value] of Object.entries(emulatorEnv)) {
      if (process.env[key] !== value) throw new Error(`Unsafe emulator configuration: ${key}`);
    }
  } else if (!/^pr-\d+\/[a-f0-9]{40}\/[\w-]+$/.test(process.env['STORAGE_LIVE_PREFIX'] ?? '')) {
    throw new Error('Live tests require an isolated PR/SHA/run prefix');
  }
  return { live, prefix: `${live ? process.env['STORAGE_LIVE_PREFIX'] : 'contract'}/${randomUUID()}/` };
}

export const providers = ['S3', 'GCS'] as const;
export type Provider = (typeof providers)[number];

// eslint-disable-next-line max-lines-per-function
export async function adapter(provider: Provider) {
  const { live, prefix } = configuration();
  const strategy =
    provider === 'S3'
      ? new FileStorageS3({
          maxPayloadSize: 8,
          bucket: process.env.S3_BUCKET,
          region: process.env.S3_REGION,
          ...(live
            ? {}
            : {
                endpoint: emulatorEnv['S3_ENDPOINT'],
                forcePathStyle: true,
                credentials: {
                  accessKeyId: emulatorEnv['AWS_ACCESS_KEY_ID'],
                  secretAccessKey: emulatorEnv['AWS_SECRET_ACCESS_KEY'],
                },
              }),
        })
      : new FileStorageGoogle({
          maxPayloadSize: 8,
          projectId: process.env.GC_PROJECT_ID,
          bucketName: process.env.GC_BUCKET,
          ...(live
            ? {}
            : {
                clientOptions: {
                  apiEndpoint: emulatorEnv['STORAGE_EMULATOR_HOST'],
                  useAuthWithCustomEndpoint: false,
                  authClient: new PassThroughClient(),
                },
              }),
        });
  strategy.config.filePath = ({ fileName }: { fileName: string }) => `${prefix}${fileName}`;
  const module = await Test.createTestingModule({
    imports: [FileStorageModule.forRootAsync({ useFactory: () => strategy })],
  }).compile();
  const storage = module.get(FileStorageService);
  return {
    storage,
    size: async (filePath: string) => {
      const metadata = await storage.getFileMeta({ filePath });
      return Number('ContentLength' in metadata ? metadata.ContentLength : 'size' in metadata ? metadata.size : NaN);
    },
    close: async () => {
      try {
        await storage.deleteDir({ dirPath: '' });
      } finally {
        if (strategy instanceof FileStorageS3) strategy.config.s3.destroy();
        await module.close();
      }
    },
  };
}
