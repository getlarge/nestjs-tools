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
 * Ory Keto responded, but without a usable result for at least one relation tuple.
 */
export class OryPermissionCheckError extends Error {
  override readonly name = 'OryPermissionCheckError';
}
