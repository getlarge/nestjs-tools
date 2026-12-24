import {
  createPermissionCheckQuery,
  createRelationship,
  parseRelationTuple,
  RelationTuple,
} from '@getlarge/keto-relations-parser';
import { CanActivate, ExecutionContext, ForbiddenException, Injectable, mixin, Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { CheckPermissionResultWithError, PermissionApiExpandPermissionsRequest } from '@ory/client';
import { from, lastValueFrom, mergeMap } from 'rxjs';

import { OryPermissionCheckError, OryPermissionDeniedError } from './ory-authorization.errors';
import { EnhancedRelationTupleFactory, getOryPermissionChecks } from './ory-permission-checks.decorator';
import { OryPermissionsService } from './ory-permissions';
import {
  DEFAULT_MAX_BATCH_CHECK_SIZE,
  DEFAULT_MAX_CONCURRENT_REQUESTS,
} from './ory-permissions/ory-permissions.interfaces';

export type EvaluationResult = {
  results: {
    [tuple: string]: {
      allowed: boolean;
      parentType: 'AND' | 'OR' | null;
    };
  };
  allowed: boolean;
};

export interface OryAuthorizationGuardOptions {
  /**
   * Depth of batch permission checks and of the expansion of relation tuples
   * without a subject. Default is 3. Without `supportBatchPermissionCheck`,
   * checks use the depth configured in Keto instead.
   */
  maxDepth: number;
  /**
   * Depth of the check of one relation tuple. When it returns `undefined`, the
   * check uses the same depth as without this option.
   *
   * When a check is denied, Keto may have expanded every member of a relation
   * down to the maximum depth, so the lowest depth that can resolve a relation
   * is the cheapest.
   *
   * WARNING: a depth that is too low denies access, except for a permission that
   * uses `!`, directly or through another permission: it can ALLOW access that
   * the policy denies. Do not lower the depth of these permissions.
   *
   * It must be a positive integer: Keto reads 0 or less as its own maximum depth.
   *
   * Keto accepts one depth per batch: the guard sends separate batches for each
   * depth.
   *
   * It does not apply to relation tuples without a subject (`Toy:car#owners`).
   */
  resolveMaxDepth?: (tuple: RelationTuple) => number | undefined;
  postCheck?: (this: IAuthorizationGuard, result: EvaluationResult) => void;
  /**
   * Creates the error that the guard throws. Default is a `ForbiddenException`, whatever the reason.
   * It does not receive the errors thrown by the functions given to `@OryPermissionChecks` or by `postCheck`:
   * the guard does not catch them.
   *
   * `error` tells the reasons apart:
   * - `OryPermissionDeniedError`: Ory Keto denied access.
   * - `OryPermissionCheckError`: Ory Keto could not check at least one relation tuple.
   * - Any other error, for example `OryError` when the request to Ory Keto failed.
   */
  unauthorizedFactory: (this: IAuthorizationGuard, ctx: ExecutionContext, error: unknown) => Error;
}

/** Conditions without functions: each string is one relation tuple. */
type ResolvedCondition = string | { type: 'AND' | 'OR'; conditions: ResolvedCondition[] };

export type NestedCondition = {
  type: 'AND' | 'OR';
  conditions: (boolean | NestedCondition)[];
};

export type EnhancedNestedCondition = boolean | NestedCondition;

/** An interface, and not an abstract class, so that applications can extend the guard and call `super`. */
export interface IAuthorizationGuard extends CanActivate {
  options: OryAuthorizationGuardOptions;
  evaluateConditions(factory: EnhancedRelationTupleFactory, context: ExecutionContext): Promise<EvaluationResult>;
}

const defaultOptions: OryAuthorizationGuardOptions = {
  unauthorizedFactory: () => {
    return new ForbiddenException();
  },
  maxDepth: 3,
};

/**
 * For a relation tuple with an unknown namespace, a batch check returns this error, and a single check a denial.
 * This applies to namespaces defined in the Ory Permission Language.
 */
const KETO_NOT_FOUND = 'The requested resource could not be found';

const isUsableResult = (result?: CheckPermissionResultWithError): boolean =>
  typeof result?.allowed === 'boolean' && (!result.error || (!result.allowed && result.error === KETO_NOT_FOUND));

/** A batch check responds with 200 even when it could not check some of its relation tuples. */
function assertBatchResults(
  results: CheckPermissionResultWithError[] | undefined,
  relations: string[],
): asserts results is CheckPermissionResultWithError[] {
  if (!Array.isArray(results) || results.length !== relations.length) {
    const received = Array.isArray(results) ? results.length : 'no list';
    throw new OryPermissionCheckError(
      `Expected ${relations.length} results from the batch permission check, received ${received}`,
    );
  }
  const index = results.findIndex((result) => !isUsableResult(result));
  if (index !== -1) {
    throw new OryPermissionCheckError(
      `Could not check ${relations[index]}: ${results[index]?.error ?? 'invalid result'}`,
    );
  }
}

export const OryAuthorizationGuard = (
  options: Partial<OryAuthorizationGuardOptions> = {},
): Type<IAuthorizationGuard> => {
  @Injectable()
  class AuthorizationGuard implements IAuthorizationGuard {
    constructor(
      readonly reflector: Reflector,
      readonly oryService: OryPermissionsService,
    ) {}

    get options(): OryAuthorizationGuardOptions {
      return {
        ...defaultOptions,
        ...options,
      };
    }

    /**
     * Calls the functions once, so that the tuples sent to Keto and the
     * evaluation of their results always follow the same structure.
     */
    private resolveConditions(factory: EnhancedRelationTupleFactory, context: ExecutionContext): ResolvedCondition {
      if (typeof factory === 'string') {
        return factory;
      }
      if (typeof factory === 'function') {
        return this.resolveConditions(factory(context), context);
      }
      return {
        type: factory.type,
        conditions: factory.conditions.map((condition) => this.resolveConditions(condition, context)),
      };
    }

    private flattenConditions(
      condition: ResolvedCondition,
      context: ExecutionContext,
      parentType: 'AND' | 'OR' | null = null,
    ): { tuple: RelationTuple; relation: string; type: 'AND' | 'OR' | null }[] {
      if (typeof condition !== 'string') {
        return condition.conditions.flatMap((cond) => this.flattenConditions(cond, context, condition.type));
      }

      const result = parseRelationTuple(condition);
      if (result.hasError()) {
        throw this.options.unauthorizedFactory.bind(this)(context, result.error);
      }

      return [{ tuple: result.value, relation: condition, type: parentType }];
    }

    private evaluateLogicalStructure(condition: EnhancedNestedCondition): boolean {
      if (typeof condition === 'boolean') {
        return condition;
      }
      // `every` is true for an empty list: a condition that checks nothing must not allow access
      if (condition.conditions.length === 0) {
        return false;
      }
      if (condition.type === 'AND') {
        return condition.conditions.every((cond) => {
          if (typeof cond === 'boolean') {
            return cond;
          }
          return this.evaluateLogicalStructure(cond);
        });
      } else if (condition.type === 'OR') {
        return condition.conditions.some((cond) => {
          if (typeof cond === 'boolean') {
            return cond;
          }
          return this.evaluateLogicalStructure(cond);
        });
      }
      return false; // Fallback, should not reach here
    }

    private constructEvaluationResult(
      resolvedCondition: ResolvedCondition,
      flattenedConditions: ReturnType<AuthorizationGuard['flattenConditions']>,
      permissionResults: boolean[],
    ): EvaluationResult {
      const evaluationResult: EvaluationResult = {
        results: {},
        allowed: false,
      };
      let index = 0;

      function replaceWithResults(condition: ResolvedCondition): EnhancedNestedCondition {
        if (typeof condition === 'string') {
          const allowed = permissionResults[index];
          const { relation, type } = flattenedConditions[index];
          evaluationResult.results[relation] = {
            allowed,
            parentType: type,
          };
          index++;
          return allowed;
        }

        return {
          type: condition.type,
          conditions: condition.conditions.map(replaceWithResults),
        };
      }

      const logicalStructure = replaceWithResults(resolvedCondition);
      evaluationResult.allowed = this.evaluateLogicalStructure(logicalStructure);

      return evaluationResult;
    }

    private resolveDepth(tuple: RelationTuple): number | undefined {
      const depth = this.options.resolveMaxDepth?.(tuple);
      if (depth !== undefined && (!Number.isInteger(depth) || depth < 1)) {
        throw new RangeError(`resolveMaxDepth must return a positive integer or undefined, received ${depth}`);
      }
      return depth;
    }

    /** All tuples of a batch have the same depth, and no batch exceeds the size that Keto accepts. */
    private createBatches<T extends { tuple: RelationTuple }>(tuples: T[]): { maxDepth: number; batch: T[] }[] {
      const groups = new Map<number, T[]>();
      for (const item of tuples) {
        const depth = this.resolveDepth(item.tuple) ?? this.options.maxDepth;
        groups.set(depth, [...(groups.get(depth) ?? []), item]);
      }
      const { maxBatchCheckSize = DEFAULT_MAX_BATCH_CHECK_SIZE } = this.oryService;
      return Array.from(groups).flatMap(([depth, group]) =>
        Array.from({ length: Math.ceil(group.length / maxBatchCheckSize) }, (_, index) => ({
          maxDepth: depth,
          batch: group.slice(index * maxBatchCheckSize, (index + 1) * maxBatchCheckSize),
        })),
      );
    }

    /** Stops at the first error: the requests that have not started are not sent, the others are not cancelled. */
    private async forEachConcurrently<T>(items: T[], callback: (item: T) => Promise<void>): Promise<void> {
      const { maxConcurrentRequests = DEFAULT_MAX_CONCURRENT_REQUESTS } = this.oryService;
      await lastValueFrom(from(items).pipe(mergeMap(callback, maxConcurrentRequests)), {
        defaultValue: undefined,
      });
    }

    async evaluateConditions(
      factory: EnhancedRelationTupleFactory,
      context: ExecutionContext,
    ): Promise<EvaluationResult> {
      const { unauthorizedFactory } = this.options;
      const resolvedCondition = this.resolveConditions(factory, context);
      const flattenedConditions = this.flattenConditions(resolvedCondition, context);
      const partialTuples: { tuple: RelationTuple; index: number }[] = [];
      const fullTuples: { tuple: RelationTuple; index: number }[] = [];

      flattenedConditions.forEach(({ tuple }, index) => {
        if (!tuple.subjectIdOrSet) {
          partialTuples.push({ tuple, index });
        } else {
          fullTuples.push({ tuple, index });
        }
      });

      const permissionResults: boolean[] = new Array(flattenedConditions.length).fill(false);

      try {
        await this.forEachConcurrently(partialTuples, async ({ tuple, index }) => {
          /**
           * !experimental and counter-inituitive: to use with care
           * We check that this resolves to no children, meaning that the object has no relations with any subject => it is public
           */
          const { data } = await this.oryService.expandPermissions({
            ...(tuple as PermissionApiExpandPermissionsRequest),
            maxDepth: this.options.maxDepth,
          });
          /**
           * When there are no relations, Keto responds with 200 and { code: 404, ... }. Only this response allows access:
           * a response without children can also mean that the relations are below the maximum depth.
           **/
          permissionResults[index] = (data as { code?: number }).code === 404;
        });

        if (this.oryService.supportBatchPermissionCheck) {
          await this.forEachConcurrently(this.createBatches(fullTuples), async ({ maxDepth, batch }) => {
            const { data } = await this.oryService.batchCheckPermission({
              batchCheckPermissionBody: {
                tuples: batch.map(({ tuple }) => createRelationship(tuple).unwrapOrThrow()),
              },
              maxDepth,
            });
            const results: CheckPermissionResultWithError[] | undefined = data.results;
            assertBatchResults(
              results,
              batch.map(({ index }) => flattenedConditions[index].relation),
            );
            batch.forEach(({ index }, arrayIndex) => {
              permissionResults[index] = results[arrayIndex].allowed;
            });
          });
        } else {
          await this.forEachConcurrently(fullTuples, async ({ tuple, index }) => {
            const { data } = await this.oryService.checkPermission({
              ...createPermissionCheckQuery(tuple).unwrapOrThrow(),
              maxDepth: this.resolveDepth(tuple),
            });
            if (typeof data?.allowed !== 'boolean') {
              throw new OryPermissionCheckError(
                `Could not check ${flattenedConditions[index].relation}: invalid result`,
              );
            }
            permissionResults[index] = data.allowed;
          });
        }

        const evaluationResult = this.constructEvaluationResult(
          resolvedCondition,
          flattenedConditions,
          permissionResults,
        );

        return evaluationResult;
      } catch (error) {
        throw unauthorizedFactory.bind(this)(context, error);
      }
    }

    async canActivate(context: ExecutionContext): Promise<boolean> {
      const factories =
        getOryPermissionChecks(this.reflector, context.getHandler()) ??
        getOryPermissionChecks(this.reflector, context.getClass()) ??
        [];
      if (!factories?.length) {
        return true;
      }
      const { postCheck, unauthorizedFactory } = this.options;
      for (const factory of factories) {
        const evaluation = await this.evaluateConditions(factory, context);

        if (postCheck) {
          postCheck.bind(this)(evaluation);
        }
        if (!evaluation.allowed) {
          throw unauthorizedFactory.bind(this)(context, new OryPermissionDeniedError());
        }
      }
      return true;
    }
  }
  return mixin(AuthorizationGuard);
};
