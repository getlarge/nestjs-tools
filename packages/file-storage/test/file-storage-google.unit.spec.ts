import { FileStorageGoogle } from '../src/lib/file-storage-google.class';

describe('Google client configuration', () => {
  it('forwards client options without requiring a factory', () => {
    const storage = new FileStorageGoogle({
      bucketName: 'test',
      maxPayloadSize: 1,
      clientOptions: {
        projectId: 'client-project',
        apiEndpoint: 'http://127.0.0.1:9000',
        useAuthWithCustomEndpoint: false,
        retryOptions: { autoRetry: false, maxRetries: 1 },
      },
    });
    expect(storage.config.storage.projectId).toBe('client-project');
    expect(storage.config.storage.apiEndpoint).toBe('http://127.0.0.1:9000');
    expect(storage.config.storage.useAuthWithCustomEndpoint).toBe(false);
    expect(storage.config.storage.retryOptions).toMatchObject({ autoRetry: false, maxRetries: 1 });
  });

  it('gives explicit setup fields precedence and preserves other client settings', () => {
    const storage = new FileStorageGoogle({
      bucketName: 'test',
      maxPayloadSize: 1,
      projectId: 'explicit-project',
      clientOptions: { projectId: 'client-project', retryOptions: { autoRetry: false } },
    });
    expect(storage.config.storage.projectId).toBe('explicit-project');
    expect(storage.config.storage.retryOptions.autoRetry).toBe(false);
  });

  it('keeps the existing factory hook authoritative', () => {
    const client = new FileStorageGoogle({ bucketName: 'original', maxPayloadSize: 1 });
    const storage = new FileStorageGoogle(
      {
        bucketName: 'ignored',
        maxPayloadSize: 1,
        clientOptions: { projectId: 'ignored' },
      },
      () => client.config,
    );
    expect(storage.config).toBe(client.config);
    expect(storage.config.bucket).toBe('original');
  });
});
