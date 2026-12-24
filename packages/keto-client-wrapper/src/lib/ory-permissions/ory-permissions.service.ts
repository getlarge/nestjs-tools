import { OryBaseService } from '@getlarge/base-client-wrapper';
import { Inject, Injectable } from '@nestjs/common';
import { Configuration, PermissionApi } from '@ory/client';

import { DEFAULT_MAX_BATCH_CHECK_SIZE, OryPermissionsModuleOptions } from './ory-permissions.interfaces';

@Injectable()
export class OryPermissionsService extends PermissionApi {
  readonly supportBatchPermissionCheck: boolean;
  readonly maxBatchCheckSize: number;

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
    this.maxBatchCheckSize = options.maxBatchCheckSize ?? DEFAULT_MAX_BATCH_CHECK_SIZE;
    if (!Number.isInteger(this.maxBatchCheckSize) || this.maxBatchCheckSize < 1) {
      throw new Error(`maxBatchCheckSize must be a positive integer, received ${this.maxBatchCheckSize}`);
    }
  }

  get config(): Configuration {
    return this.configuration as Configuration;
  }

  set config(config: Configuration) {
    this.configuration = config;
  }
}
