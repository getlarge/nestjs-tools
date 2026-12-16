/* eslint-disable max-lines-per-function */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { after, afterEach, before, describe, it } from 'node:test';

import { adapter, providers } from './provider-adapters';

for (const provider of providers) {
  describe(`${provider} provider contract`, { timeout: 120_000 }, () => {
    let context: Awaited<ReturnType<typeof adapter>>;
    before(async () => {
      context = await adapter(provider);
    });
    afterEach(async () => {
      await context.storage.deleteDir({ dirPath: '' });
    });
    after(async () => {
      await context?.close();
    });

    it('reports a missing file', async () => {
      assert.equal(await context.storage.fileExists({ filePath: 'missing' }), false);
    });
    it('uploads and downloads buffered bytes', async () => {
      const content = randomBytes(1024);
      await context.storage.uploadFile({ filePath: 'buffer.bin', content });
      assert.deepEqual(await context.storage.downloadFile({ filePath: 'buffer.bin' }), content);
    });
    it('reports an uploaded file', async () => {
      await context.storage.uploadFile({ filePath: 'exists', content: 'hello' });
      assert.equal(await context.storage.fileExists({ filePath: 'exists' }), true);
    });
    it('uploads a multi-chunk stream and waits for remote completion', async () => {
      const content = randomBytes(6 * 1024 * 1024);
      const upload = await context.storage.uploadStream({ filePath: 'stream.bin' });
      await pipeline(Readable.from([content.subarray(0, 1024), content.subarray(1024)]), upload);
      await upload.completion;
      assert.deepEqual(await context.storage.downloadFile({ filePath: 'stream.bin' }), content);
    });
    it('consumes every chunk of a download stream', async () => {
      const content = randomBytes(256 * 1024);
      await context.storage.uploadFile({ filePath: 'download.bin', content });
      const stream = await context.storage.downloadStream({ filePath: 'download.bin' });
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      assert.deepEqual(Buffer.concat(chunks), content);
    });
    it('moves a file and removes its previous key', async () => {
      await context.storage.uploadFile({ filePath: 'old.txt', content: 'moved' });
      await context.storage.moveFile({ filePath: 'old.txt', newFilePath: 'new.txt' });
      assert.equal(await context.storage.fileExists({ filePath: 'old.txt' }), false);
      assert.equal((await context.storage.downloadFile({ filePath: 'new.txt' })).toString(), 'moved');
    });
    it('returns file size metadata', async () => {
      await context.storage.uploadFile({ filePath: 'metadata', content: 'hello' });
      assert.equal(await context.size('metadata'), 5);
    });
    it('lists an empty prefix', async () => {
      assert.deepEqual(await context.storage.readDir({ dirPath: 'empty' }), []);
    });
    it('lists nested files with the documented provider semantics', async () => {
      await context.storage.uploadFile({ filePath: 'folder/a.txt', content: 'a' });
      await context.storage.uploadFile({ filePath: 'folder/nested/b.txt', content: 'b' });
      const result = await context.storage.readDir({ dirPath: 'folder' });
      // GCS readDir is recursive and does not synthesize folder entries. Keep
      // that limitation explicit instead of normalizing it away in the adapter.
      assert.deepEqual(result.sort(), provider === 'S3' ? ['a.txt', 'nested'] : ['a.txt', 'nested/b.txt']);
    });
    it('deletes a file', async () => {
      await context.storage.uploadFile({ filePath: 'delete', content: 'gone' });
      assert.equal(await context.storage.deleteFile({ filePath: 'delete' }), true);
      assert.equal(await context.storage.fileExists({ filePath: 'delete' }), false);
    });
    it('deletes a directory recursively while preserving its sibling', async () => {
      await context.storage.uploadFile({ filePath: 'dir/a', content: 'a' });
      await context.storage.uploadFile({ filePath: 'dir/nested/b', content: 'b' });
      await context.storage.uploadFile({ filePath: 'sibling/c', content: 'c' });
      await context.storage.deleteDir({ dirPath: 'dir/' });
      assert.equal(await context.storage.fileExists({ filePath: 'dir/a' }), false);
      assert.equal(await context.storage.fileExists({ filePath: 'dir/nested/b' }), false);
      // SeaweedFS retains empty CommonPrefixes in ListObjects v1. Verify the
      // deleted leaf's contents rather than treating its physical folder as an object.
      assert.deepEqual(await context.storage.readDir({ dirPath: 'dir/nested' }), []);
      assert.equal(await context.storage.fileExists({ filePath: 'sibling/c' }), true);
    });
  });
}
