# keto-client-wrapper

[![npm][npm-image]][npm-url]

[npm-image]: https://img.shields.io/npm/v/@getlarge/keto-client-wrapper.svg?style=flat
[npm-url]: https://npmjs.org/package/@getlarge/keto-client-wrapper

This library is a wrapper around the [Ory Keto](https://www.ory.sh/keto/docs/) client - [@ory/client](https://github.com/ory/client-js). It provides :

- `OryRelationshipsModule`: a module to interact with the Ory Keto Relationships API
- `OryPermissionsModule`: a module to interact with the Ory Keto Permissions API
- `OryAuthorizationGuard`: a guard to protect your routes based on the Ory Keto permissions

## Install

```sh
npm install @getlarge/keto-client-wrapper
```

## Usage

Import the module in your app:

```ts
import {
  OryRelationshipsModule,
  OryPermissionsModule,
} from '@getlarge/keto-client-wrapper';
import { Module } from '@nestjs/common';

@Module({
   imports: [
    OryRelationshipsModule.forRoot({
      basePath: 'http://localhost:4467',
      accessToken: 'my-access-token',
    }),
    OryPermissionsModule.forRootAsync({
      useFactory: () => ({
        basePath: 'http://localhost:4466',
      }),
    }),
  ],
})

```

Inject the service in your provider:

```ts
import { OryRelationshipsService } from '@getlarge/keto-client-wrapper';
import { Injectable } from '@nestjs/common';

@Injectable()
export class YourService {
  constructor(private readonly oryRelationshipsService: OryRelationshipsService) {}
}
```

Use the Guard to protect your routes:

```ts
import { OryAuthorizationGuard, OryPermissionChecks } from '@getlarge/keto-client-wrapper';
import { RelationTupleBuilder } from '@getlarge/keto-relations-parser';
import { Controller, Get, Logger, UseGuards } from '@nestjs/common';

@Controller()
export class YourController {
  @OryPermissionChecks((ctx) => {
    const req = ctx.switchToHttp().getRequest();
    const currentUserId = req.headers['x-current-user-id'] as string;
    const resourceId = req.params.id;
    return new RelationTupleBuilder().subject('User', currentUserId).isIn('owners').of('Toy', resourceId).toString();
  })
  @UseGuards(
    OryAuthorizationGuard({
      postCheck({ results, allowed }) {
        Logger.log('results', results);
        Logger.log('allowed', allowed);
      },
    }),
  )
  @Get()
  getArticles() {
    return 'Articles';
  }
}
```

`@OryPermissionChecks` also works on a controller class. The guard then applies its checks to every route of the controller, except the routes that have their own `@OryPermissionChecks`: those replace the checks of the controller.

A condition with no relation tuples, such as `{ type: 'AND', conditions: [] }`, denies access.

### Set the depth of each permission check

With `supportBatchPermissionCheck`, the guard checks every relation tuple with the same `maxDepth` (3 by default). Without it, Keto uses its own maximum depth. When one of your permissions needs a high depth, the simple ones pay for it: before Keto denies a check, it may expand every member of a relation, one SQL query at a time.

Use `resolveMaxDepth` to give each relation tuple the lowest depth it needs:

```ts
OryAuthorizationGuard({
  maxDepth: 8,
  resolveMaxDepth: ({ namespace }) => (namespace === 'Group' ? 2 : undefined),
});
```

- When it returns `undefined`, the check uses the same depth as without this option.
- Keto accepts one depth per batch, so the guard sends separate batches for each depth, in parallel.
- It must return a positive integer or `undefined`. Keto never goes deeper than its own `limit.max_read_depth`, which is 5 by default.
- Test the depth of each permission against your own namespaces, both for users who have access and for users who don't. With members stored as subject sets, such as `Group:admin#members@User:bob`, a direct membership needs 2.
- It does not apply to relation tuples without a subject, such as `Toy:car#owners`, which always use `maxDepth`.

> [!WARNING]
> **Do not lower the depth of a permission that uses `!`**, directly or through another permission. For other permissions, a depth that is too low denies access. With `!`, it can **allow** access that your policy denies: Keto reads "not found within this depth" as "not a member", and `!` turns that into "allowed".
>
> For example, with `steal: (ctx) => !this.related.owners.includes(ctx.subject)`, an owner is denied at depth 2, but allowed at depth 1. The same applies to `maxDepth`.

### Set the size of batch permission checks

With `supportBatchPermissionCheck`, the guard checks the relation tuples of a route in batches. Keto refuses a batch with more than `limit.max_batch_check_size` relation tuples, which is 10 by default, so the guard splits larger ones.

If you raise the limit in Keto, set `maxBatchCheckSize` to the same value to send fewer requests. If your limit is lower than 10, you must set it:

```ts
OryPermissionsModule.forRoot({
  basePath: 'http://localhost:4466',
  supportBatchPermissionCheck: true,
  maxBatchCheckSize: 50,
});
```

### Limit the requests to Keto

The guard keeps at most 10 requests to Keto in flight for one incoming request: batches, single checks, or expansions of relation tuples without a subject. Set `maxConcurrentRequests` in the options of `OryPermissionsModule` to change this limit.

### Tell a denied permission from a failed check

By default, the guard throws a `ForbiddenException` whether Keto denies access or cannot be reached. Use `unauthorizedFactory` to respond differently:

```ts
OryAuthorizationGuard({
  unauthorizedFactory(ctx, error) {
    if (error instanceof OryPermissionDeniedError) {
      return new ForbiddenException();
    }
    Logger.error(error);
    return new ServiceUnavailableException();
  },
});
```

`error` is one of:

- `OryPermissionDeniedError`: Keto denied access.
- `OryPermissionCheckError`: Keto could not check at least one relation tuple, for example because its relation does not exist in the namespace. The message names the relation tuple.
- Any other error, such as an `OryError` when the request to Keto failed, or the error of a relation tuple that is not valid.

The guard does not catch the errors thrown by your own functions in `@OryPermissionChecks` or by `postCheck`: NestJS handles them as usual.

## Development

### Building

Run `nx build keto-client-wrapper` to build the library.

### Running unit tests

Run `nx test keto-client-wrapper` to execute the unit tests via [Jest](https://jestjs.io).
