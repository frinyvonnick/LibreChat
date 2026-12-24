/* eslint jest/expect-expect: [warn, { assertFunctionNames: ['expect', '**.expect'] }] */
/**
 * Fork (snotra): the skill management API for a machine client of a single-organization
 * deployment, whose users have no tenant (feature `tenantless-machine-account` of UPSTREAM.md).
 */
import express from 'express';
import request from 'supertest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createModels, createMethods, tenantStorage } from '@librechat/data-schemas';
import { PermissionBits, Permissions, PermissionTypes } from 'librechat-data-provider';
import type { AllMethods, IRole, IUser } from '@librechat/data-schemas';
import type { ServerRequest } from '~/types';
import { createSkillManagementHandlers } from './management';
import { createSkillsHandlers } from './handlers';

const author = new Types.ObjectId();
const tenantlessUser = { id: author.toString(), _id: author, role: 'USER' } as IUser;
const tenantUser = { ...tenantlessUser, tenantId: 'foreign' } as IUser;
let server: MongoMemoryServer;
let db: AllMethods;
let app: express.Express;
let currentUser: IUser;
let tenantlessSkillId: string;
let tenantSkillId: string;
let canUseSkills: boolean;
let deletedSkillIds: string[];

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  await mongoose.connect(server.getUri());
  createModels(mongoose);
  db = createMethods(mongoose);
});
afterAll(async () => {
  await mongoose.disconnect();
  await server?.stop();
});
beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  currentUser = tenantlessUser;
  canUseSkills = true;
  deletedSkillIds = [];
  const { skill: tenantless } = await db.createSkill({
    name: 'tenantless-skill',
    description: 'A skill of the single organization, stored without tenant.',
    body: 'Original instructions',
    author,
    authorName: 'Test',
  });
  tenantlessSkillId = tenantless._id.toString();
  const { skill: tenantSkill } = await tenantStorage.run({ tenantId: 'foreign' }, () =>
    db.createSkill({
      name: 'foreign-skill',
      description: 'A skill that belongs to a tenant.',
      body: 'Foreign instructions',
      author,
      authorName: 'Test',
      tenantId: 'foreign',
    }),
  );
  tenantSkillId = tenantSkill._id.toString();
  /** The tenant's skill is the most recent one, so it heads the first page. */
  await mongoose.connection
    .collection('skills')
    .updateOne(
      { _id: new Types.ObjectId(tenantSkillId) },
      { $set: { updatedAt: new Date(Date.now() + 60_000) } },
    );
  const everySkill = async () => [
    new Types.ObjectId(tenantlessSkillId),
    new Types.ObjectId(tenantSkillId),
  ];
  const management = createSkillManagementHandlers({
    handlers: createSkillsHandlers({
      ...db,
      deleteSkillById: async (id) => {
        deletedSkillIds.push(id.toString());
        throw new Error('The tenantless tests delete nothing');
      },
      listSkillFiles: db.listSkillFiles,
      findAccessibleResources: everySkill,
      findPubliclyAccessibleResources: async () => [],
      hasPublicPermission: async () => false,
      grantPermission: async () => undefined,
      getStrategyFunctions: () => ({ deleteFile: async () => undefined }),
      isValidObjectIdString: (id) => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id),
    }),
    getSkillById: db.getSkillById,
    getRoleByName: async () =>
      ({
        permissions: {
          [PermissionTypes.SKILLS]: { [Permissions.USE]: canUseSkills, [Permissions.CREATE]: true },
        },
      }) as IRole,
    checkPermission: async ({ requiredPermission }) =>
      [PermissionBits.VIEW, PermissionBits.EDIT, PermissionBits.DELETE].includes(
        requiredPermission,
      ),
    saveFile: async ({ relativePath, content }) => ({
      relativePath,
      bytes: Buffer.byteLength(content),
    }),
    hasCapability: async () => false,
  });
  app = express();
  app.use(express.json());
  /** Like the management auth: a tenantless binding runs without tenant context. */
  app.use((req, _res, next) => {
    req.user = currentUser;
    (req as ServerRequest).config = {} as ServerRequest['config'];
    tenantStorage.run({ tenantId: currentUser.tenantId }, next);
  });
  app.get('/skills', async (req, res) => {
    await management.list(req, res);
  });
  app.get('/skills/:id', async (req, res) => {
    await management.get(req, res);
  });
  app.patch('/skills/:id', async (req, res) => {
    await management.update(req, res);
  });
  app.post('/skills', async (req, res) => {
    await management.create(req, res);
  });
  app.delete('/skills/:id', async (req, res) => {
    await management.delete(req, res);
  });
  app.get('/skills/:id/files', async (req, res) => {
    await management.listFiles(req, res);
  });
  app.get('/skills/:id/files/:relativePath', async (req, res) => {
    await management.getFile(req, res);
  });
  app.put('/skills/:id/files/:relativePath', async (req, res) => {
    await management.updateFile(req, res);
  });
  app.delete('/skills/:id/files/:relativePath', async (req, res) => {
    await management.deleteFile(req, res);
  });
});

/** The skill of the tenant, read in its own tenant context. */
const readTenantSkill = () =>
  tenantStorage.run({ tenantId: 'foreign' }, () => db.getSkillById(tenantSkillId));

it('lets a user without tenant list, read and update the skills of the tenantless partition', async () => {
  const list = await request(app).get('/skills').expect(200);
  expect(list.body.data.map((skill: { id: string }) => skill.id)).toEqual([tenantlessSkillId]);
  await request(app).get(`/skills/${tenantlessSkillId}`).expect(200);
  const updated = await request(app)
    .patch(`/skills/${tenantlessSkillId}`)
    .send({ expectedVersion: 1, body: 'Updated in place' })
    .expect(200);
  expect(updated.body.body).toBe('Updated in place');
});

it('never lets a user without tenant reach a skill that has a tenant', async () => {
  await request(app).get(`/skills/${tenantSkillId}`).expect(404);
  await request(app)
    .patch(`/skills/${tenantSkillId}`)
    .send({ expectedVersion: 1, body: 'Forged' })
    .expect(404);
  expect((await readTenantSkill())?.body).toBe('Foreign instructions');
});

it('never lets a user with a tenant reach a skill of the tenantless partition', async () => {
  currentUser = tenantUser;
  await request(app).get(`/skills/${tenantlessSkillId}`).expect(404);
  await request(app)
    .patch(`/skills/${tenantlessSkillId}`)
    .send({ expectedVersion: 1, body: 'Forged' })
    .expect(404);
  expect((await db.getSkillById(tenantlessSkillId))?.body).toBe('Original instructions');
});

it('pages the tenantless partition without leaking a more recent skill of a tenant', async () => {
  const seen: string[] = [];
  let cursor: string | null = null;
  do {
    const page: request.Response = await request(app)
      .get('/skills')
      .query(cursor ? { limit: 1, cursor } : { limit: 1 })
      .expect(200);
    if (page.body.after)
      expect(Buffer.from(page.body.after, 'base64').toString('utf8')).not.toContain(tenantSkillId);
    if (page.body.has_more) expect(page.body.data).not.toHaveLength(0);
    seen.push(...page.body.data.map((skill: { id: string }) => skill.id));
    cursor = page.body.has_more ? page.body.after : null;
  } while (cursor);
  expect(seen).toEqual([tenantlessSkillId]);
});

it('refuses a user without tenant whose role lacks SKILLS USE', async () => {
  canUseSkills = false;
  const list = await request(app).get('/skills').expect(403);
  expect(list.body.error.code).toBe('permission_denied');
  await request(app).get(`/skills/${tenantlessSkillId}`).expect(403);
});

it('neither deletes nor touches the files of a skill that has a tenant, for a user without tenant', async () => {
  const before = await readTenantSkill();
  await request(app).delete(`/skills/${tenantSkillId}`).expect(404);
  await request(app).get(`/skills/${tenantSkillId}/files`).expect(404);
  await request(app).get(`/skills/${tenantSkillId}/files/notes.md`).expect(404);
  await request(app)
    .put(`/skills/${tenantSkillId}/files/notes.md`)
    .send({ content: 'Forged' })
    .expect(404);
  await request(app).delete(`/skills/${tenantSkillId}/files/notes.md`).expect(404);
  expect(deletedSkillIds).toEqual([]);
  const after = await readTenantSkill();
  expect(after?.body).toBe('Foreign instructions');
  expect(after?.version).toBe(before?.version);
  expect(after?.fileCount ?? 0).toBe(before?.fileCount ?? 0);
});

it('creates the skill of a user without tenant in the tenantless partition', async () => {
  const created = await request(app)
    .post('/skills')
    .send({
      name: 'machine-skill',
      description: 'A skill created by the machine client.',
      body: 'Machine instructions',
    })
    .expect(201);
  const stored = await mongoose.connection
    .collection('skills')
    .findOne({ _id: new Types.ObjectId(created.body.id) });
  expect(stored?.body).toBe('Machine instructions');
  expect(stored?.tenantId ?? null).toBeNull();
});
