export { OryPermissionCheckError, OryPermissionDeniedError } from './lib/ory-authorization.errors';
export {
  type EvaluationResult,
  type IAuthorizationGuard,
  OryAuthorizationGuard,
  type OryAuthorizationGuardOptions,
} from './lib/ory-authorization.guard';
export {
  type EnhancedRelationTupleFactory,
  getOryPermissionChecks,
  OryPermissionChecks,
  type RelationTupleCondition,
  type RelationTupleFactory,
} from './lib/ory-permission-checks.decorator';
export {
  OryPermissionsModule,
  type OryPermissionsModuleAsyncOptions,
  OryPermissionsModuleOptions,
  OryPermissionsService,
} from './lib/ory-permissions';
export {
  OryRelationshipsModule,
  type OryRelationshipsModuleAsyncOptions,
  OryRelationshipsModuleOptions,
  OryRelationshipsService,
} from './lib/ory-relationships';
export { isOryError, OryError } from '@getlarge/base-client-wrapper';
