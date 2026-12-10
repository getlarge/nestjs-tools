import { Test } from '@nestjs/testing';
import { PassThroughClient } from 'google-auth-library';
import { randomUUID } from 'node:crypto';

import { FileStorageGoogle, FileStorageModule, FileStorageS3, FileStorageService } from '../../src';
import { emulatorEnv } from './emulator-config.cjs';

export const providers = ['S3', 'GCS'] as const;
export type Provider = (typeof providers)[number];

// eslint-disable-next-line max-lines-per-function
export async function adapter(provider: Provider) {
  for (const [key, value] of Object.entries(emulatorEnv)) {
    if (process.env[key] !== value) throw new Error(`Unsafe emulator configuration: ${key}`);
  }
  const prefix = `contract/${randomUUID()}/`;
  const strategy =
    provider === 'S3'
      ? new FileStorageS3({
          maxPayloadSize: 8,
          bucket: emulatorEnv['S3_BUCKET'],
          region: emulatorEnv['S3_REGION'],
          endpoint: emulatorEnv['S3_ENDPOINT'],
          forcePathStyle: true,
          credentials: {
            accessKeyId: emulatorEnv['AWS_ACCESS_KEY_ID'],
            secretAccessKey: emulatorEnv['AWS_SECRET_ACCESS_KEY'],
          },
        })
      : new FileStorageGoogle({
          maxPayloadSize: 8,
          projectId: emulatorEnv['GC_PROJECT_ID'],
          bucketName: emulatorEnv['GC_BUCKET'],
          clientOptions: {
            apiEndpoint: emulatorEnv['STORAGE_EMULATOR_HOST'],
            useAuthWithCustomEndpoint: false,
            authClient: new PassThroughClient(),
          },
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
