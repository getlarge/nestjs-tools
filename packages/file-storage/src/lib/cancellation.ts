import { addAbortSignal, type Readable, type Writable } from 'node:stream';
import { finished } from 'node:stream/promises';

import type { FileStorageWritable } from './types';

/** Stops waiting even for APIs without native cancellation. Their I/O may continue. */
export async function abortable<T>(signal: AbortSignal | undefined, operation: () => T | Promise<T>): Promise<T> {
  signal?.throwIfAborted();
  if (!signal) return operation();
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([operation(), aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

export function cancellableStream<T extends Readable | Writable>(stream: T, signal?: AbortSignal): T {
  if (signal) addAbortSignal(signal, stream);
  return stream;
}

export function uploadCompletion(stream: Writable, signal?: AbortSignal): FileStorageWritable {
  cancellableStream(stream, signal);
  const completion = finished(stream, { cleanup: true });
  // Event-only callers remain supported without an unhandled promise rejection.
  void completion.then(
    () => stream.emit('done'),
    (error) => stream.emit('done', error),
  );
  return Object.assign(stream, { completion });
}
