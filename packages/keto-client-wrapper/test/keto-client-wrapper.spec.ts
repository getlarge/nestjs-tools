import {
  createPermissionCheckQuery,
  createRelationQuery,
  RelationTupleBuilder,
  relationTupleBuilder,
} from '@getlarge/keto-relations-parser';
import { ExecutionContext, INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test, TestingModule } from '@nestjs/testing';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import request from 'supertest';

import { OryAuthorizationGuard, OryAuthorizationGuardOptions } from '../src/lib/ory-authorization.guard';
import { OryPermissionsService } from '../src/lib/ory-permissions';
import { OryPermissionsModule } from '../src/lib/ory-permissions/ory-permissions.module';
import { OryRelationshipsModule } from '../src/lib/ory-relationships/ory-relationships.module';
import { OryRelationshipsService } from '../src/lib/ory-relationships/ory-relationships.service';
import { ExampleController } from './app.controller.mock';
import { ExampleService } from './app.service.mock';

describe('Keto client wrapper E2E', () => {
  let app: INestApplication;
  let oryPermissionService: OryPermissionsService;
  let oryRelationshipsService: OryRelationshipsService;
  const dockerComposeFile = resolve(join(__dirname, 'docker-compose.yaml'));

  const createOryRelation = async (relationTuple: RelationTupleBuilder) => {
    await oryRelationshipsService.createRelationship({
      createRelationshipBody: createRelationQuery(relationTuple.toJSON()).unwrapOrThrow(),
    });
    const { data } = await oryPermissionService.checkPermission(
      createPermissionCheckQuery(relationTuple.toJSON()).unwrapOrThrow(),
    );
    expect(data.allowed).toEqual(true);
  };

  const createOwnerRelation = async (object: string, subjectObject: string) => {
    const relationTuple = relationTupleBuilder().subject('User', subjectObject).isIn('owners').of('Toy', object);
    await createOryRelation(relationTuple);
  };

  const createAdminRelation = async (subjectObject: string) => {
    const relationTuple = relationTupleBuilder().subject('User', subjectObject).isIn('members').of('Group', 'admin');
    await createOryRelation(relationTuple);
  };

  const createPuppetmasterRelation = async (object: string) => {
    const relationTuple = relationTupleBuilder()
      .subject('Group', 'admin', 'members')
      .isIn('puppetmasters')
      .of('Toy', object);
    await createOryRelation(relationTuple);
  };

  beforeAll(() => {
    if (!process.env['CI']) {
      execFileSync('docker', ['compose', '-f', dockerComposeFile, 'up', '-d', '--wait'], {
        stdio: 'ignore',
      });
    }
  });

  afterAll(() => {
    if (!process.env['CI']) {
      execFileSync('docker', ['compose', '-f', dockerComposeFile, 'down'], {
        stdio: 'ignore',
      });
    }
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [
        OryPermissionsModule.forRoot({
          basePath: process.env['KETO_READ_URL'] ?? 'http://localhost:44660',
          supportBatchPermissionCheck: true,
        }),
        OryRelationshipsModule.forRootAsync({
          useFactory: () => ({
            basePath: process.env['KETO_WRITE_URL'] ?? 'http://localhost:44670',
            accessToken: '',
          }),
        }),
      ],
      providers: [ExampleService],
      controllers: [ExampleController],
    }).compile();

    oryPermissionService = module.get(OryPermissionsService);
    oryRelationshipsService = module.get(OryRelationshipsService);

    app = module.createNestApplication();
    await app.init();
  });

  afterEach(() => {
    return app?.close();
  });

  describe('GET /Example/:id', () => {
    it('should pass authorization when relation exists in Ory Keto', async () => {
      const object = 'car';
      const subjectObject = 'Bob';
      await createOwnerRelation(object, subjectObject);

      const { body } = await request(app.getHttpServer()).get(`/Example/${object}`).set({
        'x-current-user-id': subjectObject,
      });
      expect(body).toEqual({ message: 'OK' });
    });

    it('should fail authorization when relation does not exist in Ory Keto', async () => {
      const object = 'car';
      const subjectObject = 'Alice';

      const { body } = await request(app.getHttpServer()).get(`/Example/${object}`).set({
        'x-current-user-id': subjectObject,
      });
      expect(body).toEqual({
        message: 'Forbidden',
        statusCode: 403,
      });
    });
  });

  describe('GET /Example/complex/:id', () => {
    it('should pass authorization when relations exist in Ory Keto', async () => {
      const object = 'tractor';
      const subjectObject = 'Bob';
      await createOwnerRelation(object, subjectObject);
      await createAdminRelation(subjectObject);
      await createPuppetmasterRelation(object);

      const { body } = await request(app.getHttpServer()).get(`/Example/complex/${object}`).set({
        'x-current-user-id': subjectObject,
      });
      expect(body).toEqual({ message: 'OK' });
    });
  });

  describe('GET /Example/complex2/:id', () => {
    it('should pass authorization when relations exist in Ory Keto', async () => {
      const object = 'bike';
      const subjectObject = 'Renata';
      await createAdminRelation(subjectObject);
      await createPuppetmasterRelation(object);

      const { body } = await request(app.getHttpServer()).get(`/Example/complex2/${object}`).set({
        'x-current-user-id': subjectObject,
      });
      expect(body).toEqual({ message: 'OK' });
    });
  });

  describe('GET /Example/play/:id', () => {
    it('should fail authorization when relations does not exist in Ory Keto as owner or puppetmaster', async () => {
      const object = 'truck';
      const subjectObject = 'Isabella';

      const { body } = await request(app.getHttpServer()).get(`/Example/play/${object}`).set({
        'x-current-user-id': subjectObject,
      });
      expect(body).toEqual({
        message: 'Forbidden',
        statusCode: 403,
      });
    });

    it('should pass authorization when relations exist in Ory Keto as owner', async () => {
      const object = 'truck';
      const subjectObject = 'Honza';
      await createOwnerRelation(object, subjectObject);

      const { body } = await request(app.getHttpServer()).get(`/Example/play/${object}`).set({
        'x-current-user-id': subjectObject,
      });
      expect(body).toEqual({ message: 'OK' });
    });

    it('should pass authorization when relations exist in Ory Keto as puppetmaster', async () => {
      const object = 'xylophone';
      const subjectObject = 'Tomas';
      await createAdminRelation(subjectObject);
      await createPuppetmasterRelation(object);

      const { body } = await request(app.getHttpServer()).get(`/Example/play/${object}`).set({
        'x-current-user-id': subjectObject,
      });
      expect(body).toEqual({ message: 'OK' });
    });
  });

  describe('GET /Example/poly/:id', () => {
    it('should pass authorization when object has NO owner', async () => {
      const object = 'ice-cream';
      const subjectObject = 'Honza';

      const { body } = await request(app.getHttpServer()).get(`/Example/poly/${object}`).set({
        'x-current-user-id': subjectObject,
      });
      expect(body).toEqual({ message: 'OK' });
    });

    it('should fail authorization when object has owner', async () => {
      const object = 'ice-cream';
      await createOwnerRelation(object, 'Jean-Eude');

      const { body } = await request(app.getHttpServer()).get(`/Example/poly/${object}`).set({
        'x-current-user-id': 'Marek',
      });
      expect(body).toEqual({
        message: 'Forbidden',
        statusCode: 403,
      });
    });

    it('should pass authorization when user access its own object', async () => {
      const object = 'ice-cream';
      const subjectObject = 'Wojtek';
      await createOwnerRelation(object, subjectObject);

      const { body } = await request(app.getHttpServer()).get(`/Example/poly/${object}`).set({
        'x-current-user-id': subjectObject,
      });
      expect(body).toEqual({ message: 'OK' });
    });
  });

  describe('OryAuthorizationGuard resolveMaxDepth', () => {
    const object = 'kite';
    const player = 'Ludmila';
    const play = `Toy:${object}#play@User:${player}`;
    const membership = `Group:admin#members@User:${player}`;

    const evaluate = async (
      options: Partial<OryAuthorizationGuardOptions>,
      ...conditions: string[]
    ): Promise<Record<string, boolean>> => {
      const guard = new (OryAuthorizationGuard(options))(new Reflector(), oryPermissionService);
      const { results } = await guard.evaluateConditions({ type: 'OR', conditions }, {} as ExecutionContext);
      return Object.fromEntries(Object.entries(results).map(([tuple, { allowed }]) => [tuple, allowed]));
    };

    beforeEach(async () => {
      await createAdminRelation(player);
      await createPuppetmasterRelation(object);
    });

    it('should check each relation tuple at its own depth', async () => {
      const resolveMaxDepth: OryAuthorizationGuardOptions['resolveMaxDepth'] = ({ namespace }) =>
        namespace === 'Group' ? 2 : 3;

      await expect(evaluate({ resolveMaxDepth }, play, membership)).resolves.toEqual({
        [play]: true,
        [membership]: true,
      });
    });

    it('should deny only the relation tuple whose depth is too low', async () => {
      const resolveMaxDepth: OryAuthorizationGuardOptions['resolveMaxDepth'] = () => 2;

      await expect(evaluate({ resolveMaxDepth }, play, membership)).resolves.toEqual({
        [play]: false,
        [membership]: true,
      });
    });

    it('should check more relation tuples than Keto accepts in one batch', async () => {
      const others = Array.from({ length: 24 }, (_, index) => `Toy:unknown-${index}#play@User:${player}`);

      const results = await evaluate({}, ...others, play);

      expect(Object.keys(results)).toHaveLength(25);
      expect(Object.keys(results).filter((tuple) => results[tuple])).toEqual([play]);
    });

    it('should pass on an error that Keto reports for one relation tuple of a batch', async () => {
      const unknownRelation = `Toy:${object}#unknown@User:${player}`;

      await expect(
        evaluate({ unauthorizedFactory: (_, error) => error as Error }, play, unknownRelation),
      ).rejects.toThrow(unknownRelation);
    });

    it('should deny a relation tuple whose namespace does not exist', async () => {
      const unknownNamespace = `Unknown:${object}#play@User:${player}`;

      await expect(evaluate({}, play, unknownNamespace)).resolves.toEqual({
        [play]: true,
        [unknownNamespace]: false,
      });
    });

    it('should not report an owned object as having no owners', async () => {
      await createOwnerRelation(object, 'Zdenka');

      await expect(evaluate({ resolveMaxDepth: () => 1 }, `Toy:${object}#owners`)).resolves.toEqual({
        [`Toy:${object}#owners`]: false,
      });
    });

    it('should not report an owned object as having no owners when maxDepth is too low', async () => {
      await createOwnerRelation(object, 'Zdenka');

      await expect(evaluate({ maxDepth: 1 }, `Toy:${object}#owners`, 'Toy:unowned#owners')).resolves.toEqual({
        [`Toy:${object}#owners`]: false,
        'Toy:unowned#owners': true,
      });
    });

    // Documented in the README. If this fails because Keto now denies at depth 2, update the README.
    it.each([
      [2, true],
      [3, false],
    ])('should show that a low depth can allow a permission that uses "!": depth %p', async (depth, allowed) => {
      await createOwnerRelation('scooter', 'Zdenka');
      const steal = 'Toy:scooter#steal@User:Zdenka';

      await expect(evaluate({ resolveMaxDepth: () => depth }, steal)).resolves.toEqual({ [steal]: allowed });
    });
  });
});
