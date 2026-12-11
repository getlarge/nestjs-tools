/* eslint-disable max-lines-per-function */
import { Test, TestingModule } from '@nestjs/testing';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { after as afterAll, before as beforeAll, describe, it as nodeIt } from 'node:test';

import { FileStorageModule, FileStorageService, StorageType } from '../../src';
import {
  cloudDeleteManyContract,
  cloudTestsEnabled,
  createCloudPrefix,
  createDummyFile,
  delay,
  fileExists,
  googleCloudSetup,
  readDir,
} from '../file-storage-cloud-cases';

// Keep the cloud cases' existing individual deadlines when using node:test.
function it(name: string, run: () => Promise<void>, timeout = 10_000) {
  nodeIt(name, { timeout }, run);
}

describe('file-storage-GC live contract', { skip: !cloudTestsEnabled() }, () => {
  let fileStorage: FileStorageService<StorageType.GC>;
  let module: TestingModule;

  beforeAll(async () => {
    const setup = googleCloudSetup();
    const prefix = createCloudPrefix();
    module = await Test.createTestingModule({
      imports: [FileStorageModule.forRoot(StorageType.GC, { [StorageType.GC]: { setup } })],
    }).compile();

    fileStorage = module.get(FileStorageService);
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    fileStorage['fileStorage'].config!.filePath = (options: { request?: Request; fileName: string }): string => {
      const { fileName } = options;
      return `${prefix}${fileName}`;
    };
    await fileStorage.deleteDir({ dirPath: '' });
  });

  afterAll(async () => {
    try {
      await fileStorage?.deleteDir({ dirPath: '' });
    } finally {
      await module?.close();
    }
  });

  it('calling fileExists on a filepath that exists returns true', async () => {
    await using file = await createDummyFile(fileStorage);
    //
    const fileExists = await fileStorage.fileExists({ filePath: file.filePath });
    assert.equal(fileExists, true);
  });

  it("calling fileExists on a filepath that doesn't exist return false", async () => {
    const fileExists = await fileStorage.fileExists({ filePath: 'fileDoesntExist' });
    //
    assert.equal(fileExists, false);
  });

  it('readDir returns an empty array when no files exist', async () => {
    const res = await fileStorage.readDir({ dirPath: '' });
    assert.equal(res.length, 0);
  });

  it('uploadFile uploads a file', async () => {
    await using file = await createDummyFile(fileStorage);
    //
    const exist = await fileExists(fileStorage, file.filePath, true);
    assert.equal(exist, true);
  });

  it('moveFile moves a file to a new location and remove the previous one', async () => {
    const oldFileName = 'oldFileName.txt';
    const newFileName = 'newFileName.txt';
    await createDummyFile(fileStorage, { filePath: oldFileName, deleteAfter: false });
    //
    try {
      await fileStorage.moveFile({ filePath: oldFileName, newFilePath: newFileName });
      //
      const oldFileExists = await fileExists(fileStorage, oldFileName, false);
      assert.equal(oldFileExists, false);
      const newFileExists = await fileExists(fileStorage, newFileName, true);
      assert.equal(newFileExists, true);
    } finally {
      await fileStorage.deleteFile({ filePath: newFileName });
    }
  }, 7000);

  it('deleteFile deletes a file', async () => {
    await using file = await createDummyFile(fileStorage);
    //
    await fileStorage.deleteFile({ filePath: file.filePath });
    //
    const oldFileExists = await fileExists(fileStorage, file.filePath, false);
    assert.equal(oldFileExists, false);
  });

  it('deleteMany removes exactly the requested cloud objects across batches', async () => {
    await cloudDeleteManyContract(fileStorage);
  }, 90_000);

  it('uploadStream uploads a file', async () => {
    const filePath = randomUUID();
    const content = randomBytes(1024);
    //
    try {
      const upload = await fileStorage.uploadStream({ filePath });
      const entry = Readable.from(content);
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 3000);
      const listener = once(upload, 'done', { signal: ac.signal }).finally(() => clearTimeout(t));
      await pipeline(entry, upload);
      await listener;
      //
      const exist = await fileExists(fileStorage, filePath, true);
      assert.equal(exist, true);
    } finally {
      await fileStorage.deleteFile({ filePath });
    }
  }, 6000);

  it('downloadFile downloads a file', async () => {
    await using file = await createDummyFile(fileStorage);
    //
    const buffer = await fileStorage.downloadFile({ filePath: file.filePath });
    //
    assert.equal(buffer.toString(), file.content);
  });

  it('downloadStream downloads a file', async () => {
    await using file = await createDummyFile(fileStorage);
    //
    const stream = await fileStorage.downloadStream({ filePath: file.filePath });
    //
    assert.ok(stream instanceof Readable);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    assert.equal(Buffer.concat(chunks).toString(), file.content);
  });

  it('uploads a file to a nested directory', async () => {
    const nestedDir = 'nested';
    const nestedFileName = 'nested.txt';
    //
    try {
      await fileStorage.uploadFile({ filePath: `${nestedDir}/${nestedFileName}`, content: 'this is a nested file' });
      //
      const result = await readDir(fileStorage, nestedDir, true);
      assert.ok(result.includes(nestedFileName));
    } finally {
      await fileStorage.deleteDir({ dirPath: nestedDir });
    }
  });

  it('getFileMeta returns file metadata', async () => {
    await using file = await createDummyFile(fileStorage);
    //
    const meta = await fileStorage.getFileMeta({ filePath: file.filePath });
    //
    assert.equal(Number(meta.size), file.content.length);
  });

  it('readDir returns an array of files and folders in a directory', async () => {
    const dirPath = '';
    const filePath = randomUUID();
    const nestedFilePath = `nest/${randomUUID()}`;
    const content = randomBytes(1024);
    await fileStorage.uploadFile({ filePath, content });
    await fileStorage.uploadFile({ filePath: nestedFilePath, content });
    await delay(500);
    //
    const result = await fileStorage.readDir({ dirPath });
    //
    assert.ok(result.length >= 2);
    // GCS readDir lists files recursively rather than synthesizing folders.
    assert.ok(result.some((name) => name.endsWith(nestedFilePath)));
  }, 7000);

  it('deleteDir deletes a directory', async () => {
    const dirPath = '';
    //
    await fileStorage.deleteDir({ dirPath });
    //
    const result = await readDir(fileStorage, dirPath, false);
    assert.deepEqual(result, []);
  }, 7000);
});
