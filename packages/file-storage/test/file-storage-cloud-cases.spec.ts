import { cloudTestsEnabled, createCloudPrefix, googleCloudSetup, s3CloudSetup } from './file-storage-cloud-cases';

// eslint-disable-next-line max-lines-per-function
describe('opt-in cloud storage configuration', () => {
  const original = { ...process.env };
  beforeEach(() => {
    process.env = { ...original };
    for (const key of [
      'RUN_CLOUD_STORAGE_TESTS',
      'S3_BUCKET',
      'S3_REGION',
      'GC_BUCKET',
      'GC_PROJECT_ID',
      'S3_ENDPOINT',
      'AWS_ENDPOINT_URL',
      'AWS_ENDPOINT_URL_S3',
      'STORAGE_EMULATOR_HOST',
    ])
      delete process.env[key];
  });
  afterEach(() => {
    process.env = { ...original };
  });

  it.each([undefined, 'false', '1', 'TRUE'])('does not enable cloud tests for %s', (value) => {
    if (value !== undefined) process.env['RUN_CLOUD_STORAGE_TESTS'] = value;
    expect(cloudTestsEnabled()).toBe(false);
    expect(() => s3CloudSetup()).toThrow('RUN_CLOUD_STORAGE_TESTS=true');
  });
  it('requires explicit provider-specific bucket configuration', () => {
    process.env['RUN_CLOUD_STORAGE_TESTS'] = 'true';
    expect(() => s3CloudSetup()).toThrow('S3_BUCKET, S3_REGION');
    expect(() => googleCloudSetup()).toThrow('GC_BUCKET, GC_PROJECT_ID');
  });
  it('uses the normal AWS chain with only S3 configuration', () => {
    process.env['RUN_CLOUD_STORAGE_TESTS'] = 'true';
    process.env.S3_BUCKET = 'dedicated-s3-test';
    process.env.S3_REGION = 'eu-west-1';
    expect(s3CloudSetup()).toEqual({ bucket: 'dedicated-s3-test', region: 'eu-west-1', maxPayloadSize: 1 });
  });
  it('uses ADC with only Google configuration', () => {
    process.env['RUN_CLOUD_STORAGE_TESTS'] = 'true';
    process.env.GC_BUCKET = 'dedicated-gcs-test';
    process.env.GC_PROJECT_ID = 'test-project';
    expect(googleCloudSetup()).toEqual({
      bucketName: 'dedicated-gcs-test',
      projectId: 'test-project',
      maxPayloadSize: 1,
    });
  });
  it('rejects ambient emulator endpoints when cloud tests are enabled', () => {
    process.env['RUN_CLOUD_STORAGE_TESTS'] = 'true';
    process.env.S3_BUCKET = 'dedicated-s3-test';
    process.env.S3_REGION = 'eu-west-1';
    process.env.GC_BUCKET = 'dedicated-gcs-test';
    process.env.GC_PROJECT_ID = 'test-project';
    process.env['AWS_ENDPOINT_URL'] = 'http://127.0.0.1:18333';
    process.env['STORAGE_EMULATOR_HOST'] = 'http://127.0.0.1:19000';
    expect(() => s3CloudSetup()).toThrow('AWS_ENDPOINT_URL');
    expect(() => googleCloudSetup()).toThrow('STORAGE_EMULATOR_HOST');
  });
  it('always generates a unique narrow prefix regardless of ambient PREFIX', () => {
    process.env.PREFIX = '';
    const prefix = createCloudPrefix();
    expect(prefix).toMatch(/^cloud-contract\/[a-f0-9-]+\/$/);
    expect(createCloudPrefix()).not.toBe(prefix);
  });
});
