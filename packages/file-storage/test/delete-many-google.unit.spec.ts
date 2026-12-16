import type { Storage } from '@google-cloud/storage';

import { googleDeleteBatch, parseGoogleDeleteResponse } from '../src/lib/google-delete-many';

function response(parts: string[]) {
  return parts.map((part) => `--boundary\r\n${part}\r\n`).join('') + '--boundary--\r\n';
}

function part(id: number, status = 204) {
  return `Content-Type: application/http\r\nContent-ID: <response-delete-${id}>\r\n\r\nHTTP/1.1 ${status} Status\r\n\r\n`;
}

describe('Google deleteMany response validation', () => {
  const items = [{ filePath: 'original', key: 'transformed' }];
  const type = 'multipart/mixed; boundary="boundary"';

  it.each([
    ['missing boundary', 'application/json', '{}'],
    ['truncated body', type, '--boundary\r\n'],
    ['missing outcome', type, response([])],
    ['unknown ID', type, response([part(1)])],
    ['duplicate ID', type, response([part(0), part(0)])],
    ['invalid status', type, response([part(0).replace('HTTP/1.1 204', 'not-http')])],
  ])('rejects a %s rather than guessing success', (_name, contentType, body) => {
    expect(() => parseGoogleDeleteResponse(items, contentType, body)).toThrow();
  });

  it('keeps non-JSON object errors available to callers', () => {
    const result = parseGoogleDeleteResponse(items, type, response([part(0, 403) + 'Access denied']));
    expect(result.failed).toEqual([
      {
        filePath: 'original',
        scope: 'file',
        error: expect.objectContaining({ code: 403, details: 'Access denied' }),
      },
    ]);
  });

  it('refuses oversized payloads before sending a request', async () => {
    const makeRequest = jest.fn();
    const storage = { storageTransport: { makeRequest } } as unknown as Storage;
    await expect(
      googleDeleteBatch(storage, 'test', items, {
        filePaths: ['original'],
        options: { userProject: 'x'.repeat(10_000_000) },
      }),
    ).rejects.toThrow('smaller than 10 MB');
    expect(makeRequest).not.toHaveBeenCalled();
  });
});
