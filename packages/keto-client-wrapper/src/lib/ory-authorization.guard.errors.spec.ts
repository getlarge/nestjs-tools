import { OryBaseService } from '@getlarge/base-client-wrapper';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { AxiosHeaders } from 'axios';
import { of } from 'rxjs';

import { OryPermissionCheckError, OryPermissionDeniedError } from './ory-authorization.errors';
import { IAuthorizationGuard, OryAuthorizationGuard, OryAuthorizationGuardOptions } from './ory-authorization.guard';
import { EnhancedRelationTupleFactory, OryPermissionChecks } from './ory-permission-checks.decorator';
import { OryPermissionsModuleOptions, OryPermissionsService } from './ory-permissions';

const mockAxiosResponse = <D = object>(data: D) => {
  return {
    status: 200,
    statusText: 'OK',
    headers: {},
    config: {
      url: 'http://localhost',
      headers: new AxiosHeaders(),
    },
    data,
  };
};

describe('OryAuthorizationGuard errors and concurrency', () => {
  let oryPermissionsService: OryPermissionsService;
  let reflector: Reflector;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OryPermissionsService,
        {
          provide: OryPermissionsModuleOptions,
          useValue: {
            basePath: 'http://localhost',
            supportBatchPermissionCheck: true,
          },
        },
        {
          provide: OryBaseService,
          useValue: {
            axios: {
              request: jest.fn(),
            },
          },
        },
      ],
    }).compile();

    oryPermissionsService = module.get(OryPermissionsService);
    reflector = module.get(Reflector);
  });

  const context = {} as ExecutionContext;
  const tuples = (count: number, subject = '@User:bob') =>
    Array.from({ length: count }, (_, index) => `Doc:${index}#read${subject}`);
  const allOf = (conditions: string[]) => ({ type: 'AND', conditions }) satisfies EnhancedRelationTupleFactory;

  /** The guard passes each error it meets to unauthorizedFactory: rethrow it unchanged. */
  const passError: Partial<OryAuthorizationGuardOptions> = { unauthorizedFactory: (_, error) => error as Error };
  const createGuard = (options = passError) => new (OryAuthorizationGuard(options))(reflector, oryPermissionsService);

  describe('batch results', () => {
    const mockResults = (results: unknown) =>
      jest
        .spyOn(oryPermissionsService, 'batchCheckPermission')
        .mockResolvedValue(mockAxiosResponse({ results }) as never);
    const [first, second] = tuples(2);
    const evaluate = (options?: Partial<OryAuthorizationGuardOptions>) =>
      createGuard(options).evaluateConditions({ type: 'OR', conditions: [first, second] }, context);

    it.each<[string, unknown]>([
      ['no results', undefined],
      ['too few results', [{ allowed: true }]],
      ['too many results', [{ allowed: true }, { allowed: true }, { allowed: true }]],
      ['results that are not a list', { length: 2, 0: { allowed: true }, 1: { allowed: true } }],
    ])('should refuse a response with %s', async (_, results) => {
      mockResults(results);

      await expect(evaluate()).rejects.toThrow(OryPermissionCheckError);
    });

    it.each<[string, unknown]>([
      ['is not a boolean', { allowed: 'true' }],
      ['is missing', null],
      ['is allowed with an error', { allowed: true, error: 'The requested resource could not be found' }],
      ['has an error', { allowed: false, error: 'The request was malformed' }],
    ])('should refuse a result that %s, and name its relation tuple', async (_, result) => {
      mockResults([{ allowed: true }, result]);

      const error = await evaluate().catch((err) => err);

      expect(error).toBeInstanceOf(OryPermissionCheckError);
      expect(error.message).toContain(second);
      expect(error.message).not.toContain(first);
    });

    it('should name the relation tuple of a later batch', async () => {
      Object.defineProperty(oryPermissionsService, 'maxBatchCheckSize', { value: 1 });
      jest
        .spyOn(oryPermissionsService, 'batchCheckPermission')
        .mockImplementation(async ({ batchCheckPermissionBody } = {}) =>
          mockAxiosResponse({
            results: (batchCheckPermissionBody?.tuples ?? []).map(({ object }) =>
              object === '1' ? { allowed: false, error: 'The request was malformed' } : { allowed: true },
            ),
          }),
        );

      await expect(evaluate()).rejects.toThrow(second);
    });

    // Keto denies a single check in this case
    it('should deny a relation tuple that Keto does not find', async () => {
      mockResults([{ allowed: false, error: 'The requested resource could not be found' }, { allowed: true }]);

      const { results } = await evaluate();

      expect(results[first].allowed).toBe(false);
      expect(results[second].allowed).toBe(true);
    });

    it('should refuse access with the default options', async () => {
      mockResults([{ allowed: true }]);

      await expect(evaluate({})).rejects.toThrow('Forbidden');
    });
  });

  describe('single check results', () => {
    beforeEach(() => {
      Object.defineProperty(oryPermissionsService, 'supportBatchPermissionCheck', { value: false });
    });

    it.each<[string, unknown]>([
      ['a value that is not a boolean', { allowed: 'false' }],
      ['a condition', { allowed: { type: 'OR', conditions: [true] } }],
      ['an empty body', {}],
      ['no body', undefined],
    ])('should refuse %s, and name the relation tuple', async (_, body) => {
      jest.spyOn(oryPermissionsService, 'checkPermission').mockResolvedValue(mockAxiosResponse(body) as never);
      const [tuple] = tuples(1);

      const error = await createGuard()
        .evaluateConditions(tuple, context)
        .catch((err) => err);

      expect(error).toBeInstanceOf(OryPermissionCheckError);
      expect(error.message).toContain(tuple);
    });
  });

  describe('unauthorizedFactory', () => {
    class DocController {
      @OryPermissionChecks('Doc:1#read@User:bob')
      get() {
        return true;
      }
    }
    const handlerContext = {
      getClass: () => DocController,
      getHandler: () => DocController.prototype.get,
    } as unknown as ExecutionContext;

    it('should receive an OryPermissionDeniedError when Keto denies access', async () => {
      jest
        .spyOn(oryPermissionsService, 'batchCheckPermission')
        .mockResolvedValue(mockAxiosResponse({ results: [{ allowed: false }] }));

      await expect(createGuard().canActivate(handlerContext)).rejects.toThrow(OryPermissionDeniedError);
    });

    it('should receive the original error when the request to Keto fails', async () => {
      const outage = new Error('connect ECONNREFUSED');
      jest.spyOn(oryPermissionsService, 'batchCheckPermission').mockRejectedValue(outage);

      await expect(createGuard().canActivate(handlerContext)).rejects.toBe(outage);
    });
  });

  it('should let an application extend the guard', async () => {
    const [first, second] = tuples(2);
    class ExtendedGuard extends OryAuthorizationGuard(passError) {
      override evaluateConditions(factory: EnhancedRelationTupleFactory, ctx: ExecutionContext) {
        return super.evaluateConditions({ type: 'AND', conditions: [first, factory as string] }, ctx);
      }
    }
    jest
      .spyOn(oryPermissionsService, 'batchCheckPermission')
      .mockResolvedValue(mockAxiosResponse({ results: [{ allowed: true }, { allowed: false }] }));

    const { results } = await new ExtendedGuard(reflector, oryPermissionsService).evaluateConditions(second, context);

    expect(Object.keys(results)).toEqual([first, second]);
  });

  // Checked by the compiler: these overrides are valid for CanActivate
  it('should let an application override canActivate without a promise', () => {
    class SyncGuard extends OryAuthorizationGuard() {
      override canActivate() {
        return true;
      }
    }
    class ObservableGuard extends OryAuthorizationGuard() {
      override canActivate() {
        return of(true);
      }
    }
    const guards: IAuthorizationGuard[] = [SyncGuard, ObservableGuard].map(
      (Guard) => new Guard(reflector, oryPermissionsService),
    );

    expect(guards[0].canActivate(context)).toBe(true);
  });

  describe('maxConcurrentRequests', () => {
    /** Counts the requests in flight, and answers each of them after a tick. */
    const trackRequests = () => {
      const requests = { total: 0, inFlight: 0, peak: 0 };
      const respond = async <T>(data: T) => {
        requests.total++;
        requests.peak = Math.max(requests.peak, ++requests.inFlight);
        await new Promise((resolve) => setImmediate(resolve));
        requests.inFlight--;
        return mockAxiosResponse(data) as never;
      };
      jest
        .spyOn(oryPermissionsService, 'batchCheckPermission')
        .mockImplementation(({ batchCheckPermissionBody } = {}) =>
          respond({ results: (batchCheckPermissionBody?.tuples ?? []).map(() => ({ allowed: true })) }),
        );
      jest.spyOn(oryPermissionsService, 'checkPermission').mockImplementation(() => respond({ allowed: true }));
      jest.spyOn(oryPermissionsService, 'expandPermissions').mockImplementation(() => respond({ code: 404 }));
      return requests;
    };

    beforeEach(() => {
      Object.defineProperty(oryPermissionsService, 'maxConcurrentRequests', { value: 3 });
      Object.defineProperty(oryPermissionsService, 'maxBatchCheckSize', { value: 2 });
    });

    it.each<[string, boolean, string[], number]>([
      ['batches', true, tuples(20), 10],
      ['single checks', false, tuples(10), 10],
      ['expansions', true, tuples(10, ''), 10],
    ])('should limit the %s in flight', async (_, supportBatchPermissionCheck, conditions, total) => {
      Object.defineProperty(oryPermissionsService, 'supportBatchPermissionCheck', {
        value: supportBatchPermissionCheck,
      });
      const requests = trackRequests();

      await expect(createGuard().evaluateConditions(allOf(conditions), context)).resolves.toMatchObject({
        allowed: true,
      });

      expect(requests).toEqual({ total, inFlight: 0, peak: 3 });
    });

    // Applications may replace the service in their tests with an object that does not have the option
    it('should use the default limit when the service has none', async () => {
      Object.defineProperty(oryPermissionsService, 'maxConcurrentRequests', { value: undefined });
      const requests = trackRequests();

      await createGuard().evaluateConditions(allOf(tuples(40)), context);

      expect(requests.peak).toBe(10);
    });

    it('should not start more requests after a failure', async () => {
      const spy = jest
        .spyOn(oryPermissionsService, 'batchCheckPermission')
        .mockRejectedValue(new Error('connect ECONNREFUSED'));

      await expect(createGuard().evaluateConditions(allOf(tuples(20)), context)).rejects.toThrow('ECONNREFUSED');

      expect(spy).toHaveBeenCalledTimes(3);
    });
  });
});
