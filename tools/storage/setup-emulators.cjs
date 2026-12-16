const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { S3 } = require('@aws-sdk/client-s3');
const { emulatorEnv } = require('../../packages/file-storage/test/fixtures/emulator-config.cjs');

async function ready(name, operation) {
  const deadline = Date.now() + 90_000;
  let lastError;
  do {
    try {
      await operation();
      console.info(`${name} ready`);
      return;
    } catch (error) {
      lastError = error;
      await delay(1000);
    }
  } while (Date.now() < deadline);
  throw new Error(`${name} not ready after 90s`, { cause: lastError });
}

async function main() {
  // Provisioning is deliberately incapable of targeting a real cloud endpoint.
  for (const [key, value] of Object.entries(emulatorEnv)) assert.equal(process.env[key], value, key);
  const s3 = new S3({
    endpoint: emulatorEnv.S3_ENDPOINT,
    region: emulatorEnv.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: emulatorEnv.AWS_ACCESS_KEY_ID, secretAccessKey: emulatorEnv.AWS_SECRET_ACCESS_KEY },
    maxAttempts: 1,
  });
  try {
    await ready('SeaweedFS', () => s3.listBuckets({}, { abortSignal: AbortSignal.timeout(2000) }));
    await s3.createBucket({ Bucket: emulatorEnv.S3_BUCKET }).catch((error) => {
      if (error.name !== 'BucketAlreadyOwnedByYou') throw error;
    });
    await ready('S3 bucket', () =>
      s3.headBucket({ Bucket: emulatorEnv.S3_BUCKET }, { abortSignal: AbortSignal.timeout(2000) }),
    );
  } finally {
    s3.destroy();
  }
  const endpoint = emulatorEnv.STORAGE_EMULATOR_HOST;
  await ready('Storage Testbench', async () => {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(2000) });
    assert.equal(response.status, 200);
  });
  const response = await fetch(`${endpoint}/storage/v1/b?project=${emulatorEnv.GC_PROJECT_ID}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: emulatorEnv.GC_BUCKET }),
    signal: AbortSignal.timeout(5000),
  });
  assert.ok(
    response.ok || response.status === 409,
    `GCS bucket provisioning: ${response.status} ${await response.text()}`,
  );
  await ready('GCS bucket', async () => {
    const response = await fetch(`${endpoint}/storage/v1/b/${emulatorEnv.GC_BUCKET}`, {
      signal: AbortSignal.timeout(2000),
    });
    assert.equal(response.status, 200);
  });
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
