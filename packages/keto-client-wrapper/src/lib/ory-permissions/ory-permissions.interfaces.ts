import { OryBaseModuleOptions } from '@getlarge/base-client-wrapper';
import { InjectionToken, ModuleMetadata, OptionalFactoryDependency, Type } from '@nestjs/common';

export interface IOryPermissionsModuleOptions extends OryBaseModuleOptions {
  basePath: string;
  accessToken?: string;
  /**
   * Support batch permission check. Default is false.
   * Keep in mind that this feature is only supported in an unreleased version of Ory Keto.
   */
  supportBatchPermissionCheck?: boolean;
  /**
   * Maximum number of relation tuples in one batch permission check. The guard splits larger batches.
   * It must not exceed `limit.max_batch_check_size` in the configuration of Ory Keto, which refuses larger batches.
   * Default is 10, as in Ory Keto.
   */
  maxBatchCheckSize?: number;
  /**
   * Maximum number of requests to Ory Keto that the guard keeps in flight for one incoming request.
   * Default is 10.
   */
  maxConcurrentRequests?: number;
}

export const DEFAULT_MAX_BATCH_CHECK_SIZE = 10;
export const DEFAULT_MAX_CONCURRENT_REQUESTS = 10;

export class OryPermissionsModuleOptions extends OryBaseModuleOptions implements IOryPermissionsModuleOptions {
  basePath: string;
  accessToken?: string;
  supportBatchPermissionCheck: boolean;
  maxBatchCheckSize?: number;
  maxConcurrentRequests?: number;
  constructor(options: IOryPermissionsModuleOptions) {
    super(options);
    this.basePath = options.basePath;
    this.accessToken = options.accessToken;
    this.supportBatchPermissionCheck = options.supportBatchPermissionCheck ?? false;
    this.maxBatchCheckSize = options.maxBatchCheckSize;
    this.maxConcurrentRequests = options.maxConcurrentRequests;
  }
}

export interface OryPermissionsModuleOptionsFactory {
  createOptions(): Promise<IOryPermissionsModuleOptions> | IOryPermissionsModuleOptions;
}

export interface OryPermissionsModuleAsyncOptions extends Pick<ModuleMetadata, 'imports'> {
  useExisting?: Type<OryPermissionsModuleOptionsFactory>;
  useClass?: Type<OryPermissionsModuleOptionsFactory>;
  useFactory?: (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...args: any[]
  ) => Promise<IOryPermissionsModuleOptions> | IOryPermissionsModuleOptions;
  inject?: (InjectionToken | OptionalFactoryDependency)[];
}
