/**
 * Ory Keto answered every permission check of the route, and the result denies access.
 */
export class OryPermissionDeniedError extends Error {
  override readonly name = 'OryPermissionDeniedError';

  constructor() {
    super('Unauthorized access');
  }
}

/**
 * The response to a batch permission check has no usable result for at least one relation tuple.
 */
export class OryBatchPermissionCheckError extends Error {
  override readonly name = 'OryBatchPermissionCheckError';
}
