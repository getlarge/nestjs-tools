import { OryBaseService } from '@getlarge/base-client-wrapper';
import { Inject, Injectable } from '@nestjs/common';
import { Configuration, PermissionApi } from '@ory/client';

import {
  DEFAULT_MAX_BATCH_CHECK_SIZE,
  DEFAULT_MAX_CONCURRENT_REQUESTS,
  OryPermissionsModuleOptions,
} from './ory-permissions.interfaces';

const assertPositiveInteger = (name: string, value: number): number => {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer, received ${value}`);
  }
  return value;
};

@Injectable()
export class OryPermissionsService extends PermissionApi {
  readonly supportBatchPermissionCheck: boolean;
  readonly maxBatchCheckSize: number;
  readonly maxConcurrentRequests: number;

  constructor(
    @Inject(OryPermissionsModuleOptions)
    options: OryPermissionsModuleOptions,
    @Inject(OryBaseService) baseService: OryBaseService,
  ) {
    super(
      new Configuration({
        basePath: options.basePath,
        accessToken: options.accessToken,
      }),
      options.basePath,
      baseService.axios as ConstructorParameters<typeof PermissionApi>[2],
    );
    this.configuration ??= new Configuration({
      basePath: options.basePath,
    });
    this.supportBatchPermissionCheck = options.supportBatchPermissionCheck;
    this.maxBatchCheckSize = assertPositiveInteger(
      'maxBatchCheckSize',
      options.maxBatchCheckSize ?? DEFAULT_MAX_BATCH_CHECK_SIZE,
    );
    this.maxConcurrentRequests = assertPositiveInteger(
      'maxConcurrentRequests',
      options.maxConcurrentRequests ?? DEFAULT_MAX_CONCURRENT_REQUESTS,
    );
  }

  get config(): Configuration {
    return this.configuration as Configuration;
  }

  set config(config: Configuration) {
    this.configuration = config;
  }
}
