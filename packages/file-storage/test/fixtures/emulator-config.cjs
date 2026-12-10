// A closed local configuration: never inherit endpoint, bucket or credential
// choices from a developer's shell, dotenv, profiles, or CI cloud variables.
const emulatorEnv = {
  STORAGE_TEST_MODE: 'emulator',
  S3_ENDPOINT: 'http://127.0.0.1:18333',
  STORAGE_EMULATOR_HOST: 'http://127.0.0.1:19000',
  S3_BUCKET: 'nestjs-tools-s3-test',
  S3_REGION: 'us-east-1',
  GC_BUCKET: 'nestjs-tools-gcs-test',
  GC_PROJECT_ID: 'nestjs-tools-emulator',
  AWS_ACCESS_KEY_ID: 'emulator-only',
  AWS_SECRET_ACCESS_KEY: 'emulator-only',
  AWS_EC2_METADATA_DISABLED: 'true',
};

function localEnv(env = process.env) {
  const clean = Object.fromEntries(
    Object.entries(env).filter(([key]) => !/^(AWS_|S3_|GC_|GOOGLE_|CLOUDSDK_|GCE_|STORAGE_|PREFIX$)/.test(key)),
  );
  return { ...clean, ...emulatorEnv };
}

module.exports = { emulatorEnv, localEnv };
