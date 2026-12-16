import type { Storage } from '@google-cloud/storage';
import { randomUUID } from 'node:crypto';

import type { DeleteManyItem } from './delete-many';
import type { FileStorageDeleteManyResult } from './file-storage.types';
import type { FileStorageGoogleDeleteMany } from './file-storage-google.types';

function deleteQuery(options: FileStorageGoogleDeleteMany['options'] = {}): string {
  const query = new URLSearchParams();
  for (const name of [
    'generation',
    'userProject',
    'ifGenerationMatch',
    'ifGenerationNotMatch',
    'ifMetagenerationMatch',
    'ifMetagenerationNotMatch',
  ] as const) {
    if (options[name] !== undefined) query.set(name, String(options[name]));
  }
  return query.size ? `?${query}` : '';
}

/** Use the configured v9 SDK transport for authentication, endpoints and interceptors. */
export async function googleDeleteBatch(
  storage: Storage,
  bucket: string,
  items: DeleteManyItem[],
  args: FileStorageGoogleDeleteMany,
): Promise<FileStorageDeleteManyResult> {
  const boundary = `delete_${randomUUID()}`;
  const query = deleteQuery(args.options);
  const parts = items.map(({ key }, index) => {
    const path = `/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(key)}${query}`;
    return `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <delete-${index}>\r\n\r\nDELETE ${path} HTTP/1.1\r\n\r\n`;
  });
  // The CRLF introducing a MIME boundary belongs to the boundary, not the enclosed HTTP request.
  const body = `${parts.join('\r\n')}\r\n--${boundary}--\r\n`;
  if (Buffer.byteLength(body) >= 10_000_000) {
    throw new RangeError('Google delete batch payload must be smaller than 10 MB');
  }
  const response = await storage.storageTransport.makeRequest<string>({
    method: 'POST',
    url: new URL('/batch/storage/v1', storage.apiEndpoint).href,
    headers: { 'Content-Type': `multipart/mixed; boundary="${boundary}"` },
    data: body,
    responseType: 'text',
    signal: args.signal,
    // Retrying the whole POST can obscure individual outcomes, especially with preconditions.
    maxRetries: 0,
    retry: false,
  });
  return parseGoogleDeleteResponse(items, response.headers.get('content-type') ?? '', response.data);
}

function parsePart(part: string): { index: number; status: number; body: string } {
  const separator = part.indexOf('\r\n\r\n');
  const headers = part.slice(0, separator);
  const id = /^content-id:\s*<response-delete-(\d+)>\s*$/im.exec(headers);
  const http = part.slice(separator + 4);
  const status = /^HTTP\/1\.[01] (\d{3})(?:[^\r\n]*)\r\n/.exec(http);
  if (separator < 0 || !id || !status) throw new Error('Malformed Google delete batch response part');
  const bodyStart = http.indexOf('\r\n\r\n');
  if (bodyStart < 0) throw new Error('Missing Google delete response headers');
  return { index: Number(id[1]), status: Number(status[1]), body: http.slice(bodyStart + 4).trim() };
}

function responseError(status: number, body: string): Error {
  let details: unknown = body;
  try {
    details = JSON.parse(body);
  } catch {
    // Keep non-JSON error bodies available to callers too.
  }
  return Object.assign(new Error(`Google object delete failed with HTTP ${status}`), { code: status, details });
}

export function parseGoogleDeleteResponse(
  items: DeleteManyItem[],
  contentType: string,
  body: string,
): FileStorageDeleteManyResult {
  const match = /boundary=(?:"([^"\r\n]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = match?.[1] ?? match?.[2];
  if (!/^multipart\/mixed\s*;/i.test(contentType) || !boundary || boundary.length > 200) {
    throw new Error('Missing Google delete response multipart boundary');
  }
  const segments = body.split(`--${boundary}`);
  if (segments.length < 3 || !segments.at(-1)?.startsWith('--')) {
    throw new Error('Incomplete Google delete batch response');
  }
  const parts = segments.slice(1, -1).map(parsePart);
  const byIndex = new Map(parts.map((part) => [part.index, part]));
  if (parts.length !== items.length || byIndex.size !== items.length) {
    throw new Error('Google delete batch response count or IDs do not match the request');
  }
  const result: FileStorageDeleteManyResult = { deleted: [], failed: [] };
  items.forEach(({ filePath }, index) => {
    const part = byIndex.get(index);
    if (!part) throw new Error('Google delete batch response omitted an input ID');
    if ((part.status >= 200 && part.status < 300) || part.status === 404) {
      result.deleted.push(filePath);
    } else {
      result.failed.push({ filePath, scope: 'file', error: responseError(part.status, part.body) });
    }
  });
  return result;
}
