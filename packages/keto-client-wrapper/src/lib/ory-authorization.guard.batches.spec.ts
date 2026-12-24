import { OryBaseService } from '@getlarge/base-client-wrapper';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { AxiosHeaders } from 'axios';

import { OryAuthorizationGuard, OryAuthorizationGuardOptions } from './ory-authorization.guard';
import { EnhancedRelationTupleFactory } from './ory-permission-checks.decorator';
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

describe('OryAuthorizationGuard batches', () => {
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

  describe('resolveMaxDepth', () => {
    const context = {} as ExecutionContext;
    const factory = {
      type: 'OR',
      conditions: [
        'Doc:1#delete@User:bob',
        'Group:admin#members@User:bob',
        'Doc:1#update@User:bob',
        'Group:superadmin#members@User:bob',
      ],
    } satisfies EnhancedRelationTupleFactory;
    const depths: Record<string, number> = { Group: 2, Doc: 4 };

    const createGuard = (options: Partial<OryAuthorizationGuardOptions>) =>
      new (OryAuthorizationGuard(options))(reflector, oryPermissionsService);

    /** Allows only the listed objects, whatever the batch they are sent in. */
    const mockBatchCheck = (...allowedObjects: string[]) =>
      jest
        .spyOn(oryPermissionsService, 'batchCheckPermission')
        .mockImplementation(async ({ batchCheckPermissionBody } = {}) =>
          mockAxiosResponse({
            results: (batchCheckPermissionBody?.tuples ?? []).map(({ object, relation }) => ({
              allowed: allowedObjects.includes(`${object}#${relation}`),
            })),
          }),
        );

    const sentBatches = (spy: ReturnType<typeof mockBatchCheck>) =>
      spy.mock.calls.map(([request]) => ({
        maxDepth: request?.maxDepth,
        tuples: request?.batchCheckPermissionBody?.tuples?.map(({ object, relation }) => `${object}#${relation}`),
      }));

    it('should send a single batch with maxDepth when it is not set', async () => {
      const spy = mockBatchCheck();

      await createGuard({ maxDepth: 5 }).evaluateConditions(factory, context);

      expect(sentBatches(spy)).toEqual([
        { maxDepth: 5, tuples: ['1#delete', 'admin#members', '1#update', 'superadmin#members'] },
      ]);
    });

    it('should send one batch per depth', async () => {
      const spy = mockBatchCheck();

      await createGuard({ resolveMaxDepth: ({ namespace }) => depths[namespace] }).evaluateConditions(factory, context);

      expect(sentBatches(spy)).toEqual([
        { maxDepth: 4, tuples: ['1#delete', '1#update'] },
        { maxDepth: 2, tuples: ['admin#members', 'superadmin#members'] },
      ]);
    });

    it('should assign each result to its own relation tuple', async () => {
      // grouping by depth moves only this tuple's result: the test fails if results follow the order of the batches
      mockBatchCheck('admin#members');

      const { results } = await createGuard({
        resolveMaxDepth: ({ namespace }) => depths[namespace],
      }).evaluateConditions(factory, context);

      expect(Object.entries(results).map(([tuple, { allowed }]) => [tuple, allowed])).toEqual([
        ['Doc:1#delete@User:bob', false],
        ['Group:admin#members@User:bob', true],
        ['Doc:1#update@User:bob', false],
        ['Group:superadmin#members@User:bob', false],
      ]);
    });

    it('should fall back to maxDepth when it returns undefined', async () => {
      const spy = mockBatchCheck();

      await createGuard({
        maxDepth: 8,
        resolveMaxDepth: ({ namespace }) => (namespace === 'Group' ? 2 : undefined),
      }).evaluateConditions(factory, context);

      expect(sentBatches(spy).map(({ maxDepth }) => maxDepth)).toEqual([8, 2]);
    });

    it('should reject when one of the batches fails', async () => {
      const spy = mockBatchCheck('1#delete');
      spy.mockResolvedValueOnce(mockAxiosResponse({ results: [{ allowed: true }, { allowed: true }] }));
      spy.mockRejectedValueOnce(new Error('Keto is down'));

      await expect(
        createGuard({ resolveMaxDepth: ({ namespace }) => depths[namespace] }).evaluateConditions(factory, context),
      ).rejects.toThrow('Forbidden');
    });

    it('should set the depth of each check when batch checks are not supported', async () => {
      Object.defineProperty(oryPermissionsService, 'supportBatchPermissionCheck', { value: false });
      const spy = jest
        .spyOn(oryPermissionsService, 'checkPermission')
        .mockResolvedValue(mockAxiosResponse({ allowed: true }));

      await createGuard({
        resolveMaxDepth: ({ namespace }) => (namespace === 'Group' ? 2 : undefined),
      }).evaluateConditions(factory, context);

      expect(spy.mock.calls.map(([request]) => [request?.object, request?.maxDepth])).toEqual([
        ['1', undefined],
        ['admin', 2],
        ['1', undefined],
        ['superadmin', 2],
      ]);
    });

    it('should split the tuples of each depth, and assign results that arrive in any order', async () => {
      Object.defineProperty(oryPermissionsService, 'maxBatchCheckSize', { value: 2 });
      const conditions = Array.from({ length: 5 }, (_, index) => [
        `Doc:${index}#update@User:bob`,
        `Group:${index}#members@User:bob`,
      ]).flat();
      const allowed = ['0#update', '3#update', '4#update', '1#members', '2#members'];
      const spy = mockBatchCheck(...allowed);
      const respond = spy.getMockImplementation();
      let delay = 10;
      spy.mockImplementation(async (...args) => {
        await new Promise((resolve) => setTimeout(resolve, --delay));
        return respond?.(...args) as never;
      });

      const { results } = await createGuard({
        resolveMaxDepth: ({ namespace }) => depths[namespace],
      }).evaluateConditions({ type: 'AND', conditions }, context);

      expect(sentBatches(spy)).toEqual([
        { maxDepth: 4, tuples: ['0#update', '1#update'] },
        { maxDepth: 4, tuples: ['2#update', '3#update'] },
        { maxDepth: 4, tuples: ['4#update'] },
        { maxDepth: 2, tuples: ['0#members', '1#members'] },
        { maxDepth: 2, tuples: ['2#members', '3#members'] },
        { maxDepth: 2, tuples: ['4#members'] },
      ]);
      expect(conditions.filter((tuple) => results[tuple].allowed)).toEqual(
        conditions.filter((tuple) => allowed.some((name) => tuple.includes(`:${name}@`))),
      );
    });

    // Applications may replace the service in their tests with an object that does not have the option
    it.each([10, undefined])('should send at most 10 tuples per batch when the size is %p', async (value) => {
      if (value === undefined) {
        Object.defineProperty(oryPermissionsService, 'maxBatchCheckSize', { value });
      }
      const spy = mockBatchCheck();

      await createGuard({}).evaluateConditions(
        { type: 'AND', conditions: Array.from({ length: 12 }, (_, index) => `Doc:${index}#read@User:bob`) },
        context,
      );

      expect(sentBatches(spy).map(({ tuples }) => tuples?.length)).toEqual([10, 2]);
    });

    // Keto reads a depth of 0 or less as "the maximum depth of the server"
    it.each([0, -1, 1.5, NaN])('should refuse a depth of %p without sending a request', async (depth) => {
      const batchSpy = mockBatchCheck('1#delete');
      const checkSpy = jest
        .spyOn(oryPermissionsService, 'checkPermission')
        .mockResolvedValue(mockAxiosResponse({ allowed: true }));
      const guard = createGuard({
        resolveMaxDepth: () => depth,
        unauthorizedFactory: (_, error) => error as Error,
      });

      await expect(guard.evaluateConditions(factory, context)).rejects.toThrow(RangeError);
      Object.defineProperty(oryPermissionsService, 'supportBatchPermissionCheck', { value: false });
      await expect(guard.evaluateConditions(factory, context)).rejects.toThrow(RangeError);

      expect(batchSpy).not.toHaveBeenCalled();
      expect(checkSpy).not.toHaveBeenCalled();
    });

    it('should not apply to expanded relation tuples', async () => {
      const resolveMaxDepth = jest.fn(() => 1);
      const spy = jest
        .spyOn(oryPermissionsService, 'expandPermissions')
        .mockResolvedValue(mockAxiosResponse({ type: 'leaf' as const }));

      await createGuard({ maxDepth: 3, resolveMaxDepth }).evaluateConditions('Doc:1#owners', context);

      expect(spy).toHaveBeenCalledWith(expect.objectContaining({ maxDepth: 3 }));
      expect(resolveMaxDepth).not.toHaveBeenCalled();
    });
  });

  describe('failures and relation tuples without a subject', () => {
    const context = {} as ExecutionContext;
    const createGuard = () => new (OryAuthorizationGuard())(reflector, oryPermissionsService);
    const leaf = { type: 'leaf', tuple: { namespace: '', object: '', relation: '' } };

    it.each<[string, unknown, boolean]>([
      ['no relation', { code: 404, status: 'Not Found', message: 'no relation tuple found' }, true],
      ['relations', { type: 'union', children: [leaf] }, false],
      ['relations below the maximum depth', leaf, false],
      ['an empty body', {}, false],
      ['a body that is not JSON', '<html></html>', false],
    ])('should handle an expansion that returns %s', async (_, body, allowed) => {
      jest.spyOn(oryPermissionsService, 'expandPermissions').mockResolvedValue(mockAxiosResponse(body) as never);

      await expect(createGuard().evaluateConditions('Doc:1#owners', context)).resolves.toMatchObject({ allowed });
    });

    it('should refuse access when an expansion fails', async () => {
      jest.spyOn(oryPermissionsService, 'expandPermissions').mockRejectedValue(new Error('Keto is down'));

      await expect(createGuard().evaluateConditions('Doc:1#owners', context)).rejects.toThrow('Forbidden');
    });

    it('should refuse access when a single check fails', async () => {
      Object.defineProperty(oryPermissionsService, 'supportBatchPermissionCheck', { value: false });
      jest.spyOn(oryPermissionsService, 'checkPermission').mockRejectedValue(new Error('Keto is down'));

      await expect(createGuard().evaluateConditions('Doc:1#read@User:bob', context)).rejects.toThrow('Forbidden');
    });
  });
});
