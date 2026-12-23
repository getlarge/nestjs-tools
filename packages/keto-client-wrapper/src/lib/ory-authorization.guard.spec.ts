import { OryBaseService } from '@getlarge/base-client-wrapper';
import { ExecutionContext, Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { AxiosHeaders } from 'axios';

import { IAuthorizationGuard, OryAuthorizationGuard } from './ory-authorization.guard';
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

describe('OryAuthorizationGuard', () => {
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

  describe('evaluateConditions', () => {
    let oryAuthorizationGuard: IAuthorizationGuard;
    let context: ExecutionContext;

    beforeEach(() => {
      context = {} as ExecutionContext; // Mock execution context
      const guardFactory = OryAuthorizationGuard({});
      oryAuthorizationGuard = new guardFactory(reflector, oryPermissionsService);
    });

    it('should allow access for a single permitted relation tuple', async () => {
      const factory = () => 'user:123#access@resource:456';
      Object.defineProperty(oryPermissionsService, 'supportBatchPermissionCheck', { value: false });
      jest.spyOn(oryPermissionsService, 'checkPermission').mockResolvedValue(mockAxiosResponse({ allowed: true }));

      const result = await oryAuthorizationGuard.evaluateConditions(factory, context);
      expect(result.allowed).toBe(true);
    });

    it('should deny access if one relation in AND condition is not permitted', async () => {
      const factory = {
        type: 'AND',
        conditions: [() => 'user:123#access@resource:456', () => 'user:123#access@resource:789'],
      } satisfies EnhancedRelationTupleFactory;
      jest.spyOn(oryPermissionsService, 'batchCheckPermission').mockResolvedValueOnce(
        mockAxiosResponse({
          results: [{ allowed: false }, { allowed: true }],
        }),
      );

      const result = await oryAuthorizationGuard.evaluateConditions(factory, context);
      expect(result.allowed).toBe(false);
    });

    it('should allow access if one relation in OR condition is permitted', async () => {
      const factory = {
        type: 'OR',
        conditions: [() => 'user:123#access@resource:456', () => 'user:123#access@resource:789'],
      } satisfies EnhancedRelationTupleFactory;
      jest.spyOn(oryPermissionsService, 'batchCheckPermission').mockResolvedValueOnce(
        mockAxiosResponse({
          results: [{ allowed: false }, { allowed: true }],
        }),
      );

      const result = await oryAuthorizationGuard.evaluateConditions(factory, context);
      expect(result.allowed).toBe(true);
    });

    it('should correctly evaluate nested AND/OR conditions - 1', async () => {
      const factory = {
        type: 'AND',
        conditions: [
          {
            type: 'OR',
            conditions: [() => 'user:123#access@resource:456', () => 'user:123#access@resource:789'],
          },
          () => 'user:123#access@resource:101',
        ],
      } satisfies EnhancedRelationTupleFactory;
      jest.spyOn(oryPermissionsService, 'batchCheckPermission').mockResolvedValueOnce(
        mockAxiosResponse({
          results: [{ allowed: true }, { allowed: false }, { allowed: true }],
        }),
      );

      const result = await oryAuthorizationGuard.evaluateConditions(factory, context);
      expect(result.allowed).toBe(true);
    });

    it('should correctly evaluate nested AND/OR conditions - 2', async () => {
      const factory = {
        type: 'AND',
        conditions: [
          {
            type: 'OR',
            conditions: [() => 'user:123#access@resource:456', () => 'user:123#access@resource:789'],
          },
          () => 'user:123#access@resource:101',
        ],
      } satisfies EnhancedRelationTupleFactory;
      jest.spyOn(oryPermissionsService, 'batchCheckPermission').mockResolvedValueOnce(
        mockAxiosResponse({
          results: [{ allowed: false }, { allowed: false }, { allowed: true }],
        }),
      );

      const result = await oryAuthorizationGuard.evaluateConditions(factory, context);
      expect(result.allowed).toBe(false);
    });

    it('should correctly evaluate nested AND/OR conditions - 3', async () => {
      const factory = {
        type: 'AND',
        conditions: [
          {
            type: 'OR',
            conditions: [() => 'user:123#access@resource:456', () => 'user:123#access@resource:789'],
          },
          () => 'user:123#access@resource:101',
        ],
      } satisfies EnhancedRelationTupleFactory;
      jest.spyOn(oryPermissionsService, 'batchCheckPermission').mockResolvedValueOnce(
        mockAxiosResponse({
          results: [{ allowed: true }, { allowed: false }, { allowed: false }],
        }),
      );

      const result = await oryAuthorizationGuard.evaluateConditions(factory, context);
      expect(result.allowed).toBe(false);
    });

    it('should correctly evaluate nested AND/OR conditions - 4', async () => {
      const factory = {
        type: 'AND',
        conditions: [
          {
            type: 'OR',
            conditions: [
              {
                type: 'OR',
                conditions: [() => 'user:123#access@resource:456', () => 'user:123#access@resource:457'],
              },
              {
                type: 'AND',
                conditions: [() => 'user:123#access@resource:459', () => 'user:123#access@resource:460'],
              },
            ],
          },
          () => 'user:123#access@resource:101',
        ],
      } satisfies EnhancedRelationTupleFactory;
      jest.spyOn(oryPermissionsService, 'batchCheckPermission').mockResolvedValueOnce(
        mockAxiosResponse({
          results: [{ allowed: true }, { allowed: false }, { allowed: false }, { allowed: false }, { allowed: true }],
        }),
      );

      const result = await oryAuthorizationGuard.evaluateConditions(factory, context);
      expect(result.allowed).toBe(true);
    });

    it('should correctly evaluate nested AND/OR conditions - 5', async () => {
      const factory = {
        type: 'AND',
        conditions: [
          {
            type: 'OR',
            conditions: [
              {
                type: 'OR',
                conditions: [() => 'user:123#access@resource:456', () => 'user:123#access@resource:457'],
              },
              {
                type: 'AND',
                conditions: [() => 'user:123#access@resource:459', () => 'user:123#access@resource:460'],
              },
            ],
          },
          () => 'user:123#access@resource:101',
        ],
      } satisfies EnhancedRelationTupleFactory;
      jest.spyOn(oryPermissionsService, 'batchCheckPermission').mockResolvedValueOnce(
        mockAxiosResponse({
          results: [{ allowed: true }, { allowed: false }, { allowed: true }, { allowed: true }, { allowed: true }],
        }),
      );

      const result = await oryAuthorizationGuard.evaluateConditions(factory, context);
      expect(result.allowed).toBe(true);
    });
  });

  describe('dynamic, empty and controller-level conditions', () => {
    const A = 'Doc:1#a@User:bob';
    const B = 'Doc:1#b@User:bob';
    const C = 'Doc:1#c@User:bob';
    const context = {} as ExecutionContext;

    /** Allows only the listed relations. */
    const mockAllowedRelations = (...allowed: string[]) => {
      jest
        .spyOn(oryPermissionsService, 'batchCheckPermission')
        .mockImplementation(async ({ batchCheckPermissionBody } = {}) =>
          mockAxiosResponse({
            results: (batchCheckPermissionBody?.tuples ?? []).map(({ relation }) => ({
              allowed: allowed.includes(relation),
            })),
          }),
        );
    };

    const createGuard = () => new (OryAuthorizationGuard())(reflector, oryPermissionsService);

    const evaluate = (factory: EnhancedRelationTupleFactory) => createGuard().evaluateConditions(factory, context);

    it('should deny access when a function returns an AND condition that is partly denied', async () => {
      mockAllowedRelations('a');

      const { allowed, results } = await evaluate(() => ({ type: 'AND', conditions: [A, B] }));

      expect(allowed).toBe(false);
      expect(results).toEqual({
        [A]: { allowed: true, parentType: 'AND' },
        [B]: { allowed: false, parentType: 'AND' },
      });
    });

    it('should allow access when a function returns an OR condition and only its last tuple is allowed', async () => {
      mockAllowedRelations('b');

      await expect(evaluate(() => ({ type: 'OR', conditions: [A, B] }))).resolves.toMatchObject({ allowed: true });
    });

    it('should keep results aligned after a function that returns several tuples', async () => {
      mockAllowedRelations('a', 'b');
      const factory = {
        type: 'AND',
        conditions: [(() => ({ type: 'OR', conditions: [A, B] })) as never, C],
      } satisfies EnhancedRelationTupleFactory;

      const { allowed, results } = await evaluate(factory);

      expect(allowed).toBe(false);
      expect(results[C]).toEqual({ allowed: false, parentType: 'AND' });
    });

    it('should call each function once', async () => {
      mockAllowedRelations('a');
      const factory = jest.fn(() => A);

      await evaluate(factory);

      expect(factory).toHaveBeenCalledTimes(1);
    });

    it.each<[string, EnhancedRelationTupleFactory]>([
      ['AND', { type: 'AND', conditions: [] }],
      ['OR', { type: 'OR', conditions: [] }],
      ['AND returned by a function', () => ({ type: 'AND', conditions: [] })],
      ['AND nested in an allowed AND', { type: 'AND', conditions: [A, { type: 'AND', conditions: [] }] }],
    ])('should deny access for an empty %s condition', async (_, factory) => {
      mockAllowedRelations('a');

      await expect(evaluate(factory)).resolves.toMatchObject({ allowed: false });
    });

    describe('canActivate', () => {
      @OryPermissionChecks(A)
      class ProtectedController {
        inherited() {
          return true;
        }

        @OryPermissionChecks(B)
        overridden() {
          return true;
        }
      }

      class PublicController {
        open() {
          return true;
        }
      }

      const contextOf = (controller: Type, handler: () => unknown) =>
        ({ getClass: () => controller, getHandler: () => handler }) as unknown as ExecutionContext;

      it('should enforce the checks set on the controller', async () => {
        const controllerContext = contextOf(ProtectedController, ProtectedController.prototype.inherited);

        mockAllowedRelations();
        await expect(createGuard().canActivate(controllerContext)).rejects.toThrow('Forbidden');

        mockAllowedRelations('a');
        await expect(createGuard().canActivate(controllerContext)).resolves.toBe(true);
      });

      it('should let the checks of a handler override those of its controller', async () => {
        const handlerContext = contextOf(ProtectedController, ProtectedController.prototype.overridden);

        mockAllowedRelations('a');
        await expect(createGuard().canActivate(handlerContext)).rejects.toThrow('Forbidden');

        mockAllowedRelations('b');
        await expect(createGuard().canActivate(handlerContext)).resolves.toBe(true);
      });

      it('should allow access when neither the handler nor the controller has checks', async () => {
        await expect(
          createGuard().canActivate(contextOf(PublicController, PublicController.prototype.open)),
        ).resolves.toBe(true);
      });
    });
  });
});
