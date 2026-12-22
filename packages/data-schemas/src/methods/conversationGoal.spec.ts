import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createConversationGoalMethods } from './conversationGoal';
import { createModels } from '~/models';

jest.mock('~/config/winston', () => ({
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
}));

let mongoServer: InstanceType<typeof MongoMemoryServer>;
let methods: ReturnType<typeof createConversationGoalMethods>;

const budget = { maxRelaunches: 5, maxDurationMs: 60_000, maxTurnsWithoutTool: 2 };

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  Object.assign(mongoose.models, createModels(mongoose));
  methods = createConversationGoalMethods(mongoose);
  await mongoose.connect(mongoServer.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer?.stop();
});

afterEach(async () => {
  await mongoose.models.ConversationGoal.deleteMany({});
});

describe('conversation goals', () => {
  it('starts a goal and reads it back for its owner only', async () => {
    const startedAt = new Date('2026-12-21T10:00:00Z');
    await methods.startConversationGoal({
      user: 'user-1',
      conversationId: 'convo-1',
      agentId: 'agent-1',
      condition: 'all tests pass',
      budget,
      startedAt,
    });

    const goal = await methods.getConversationGoal('user-1', 'convo-1');
    expect(goal).toMatchObject({
      user: 'user-1',
      conversationId: 'convo-1',
      agentId: 'agent-1',
      condition: 'all tests pass',
      status: 'active',
      relaunches: 0,
      turnsWithoutTool: 0,
      budget,
    });
    expect(new Date(goal!.startedAt).getTime()).toBe(startedAt.getTime());
    expect(await methods.getConversationGoal('user-2', 'convo-1')).toBeNull();
  });

  it('replaces the previous goal of the conversation and resets its counters', async () => {
    await methods.startConversationGoal({
      user: 'user-1',
      conversationId: 'convo-1',
      condition: 'first',
      budget,
    });
    await methods.updateConversationGoal('user-1', 'convo-1', { relaunches: 3, status: 'met' });

    await methods.startConversationGoal({
      user: 'user-1',
      conversationId: 'convo-1',
      condition: 'second',
      budget,
    });

    const goal = await methods.getConversationGoal('user-1', 'convo-1');
    expect(goal).toMatchObject({ condition: 'second', status: 'active', relaunches: 0 });
    expect(goal?.lastVerdict).toBeUndefined();
    expect(await mongoose.models.ConversationGoal.countDocuments({})).toBe(1);
  });

  it('updates only when the expected state still holds', async () => {
    await methods.startConversationGoal({
      user: 'user-1',
      conversationId: 'convo-1',
      condition: 'ship it',
      budget,
    });

    const first = await methods.updateConversationGoal(
      'user-1',
      'convo-1',
      { relaunches: 1, pendingRelaunch: 1 },
      { status: 'active', relaunches: 0 },
    );
    expect(first).toMatchObject({ relaunches: 1, pendingRelaunch: 1 });

    const stale = await methods.updateConversationGoal(
      'user-1',
      'convo-1',
      { relaunches: 1 },
      { status: 'active', relaunches: 0 },
    );
    expect(stale).toBeNull();
  });

  it('records the verdict with its reason', async () => {
    await methods.startConversationGoal({
      user: 'user-1',
      conversationId: 'convo-1',
      condition: 'ship it',
      budget,
    });
    const at = new Date('2026-12-21T11:00:00Z');

    const goal = await methods.updateConversationGoal('user-1', 'convo-1', {
      status: 'met',
      lastVerdict: { verdict: 'met', reason: 'tests are green', at },
    });

    expect(goal).toMatchObject({
      status: 'met',
      lastVerdict: { verdict: 'met', reason: 'tests are green' },
    });
  });

  it('refuses an unknown status', async () => {
    await methods.startConversationGoal({
      user: 'user-1',
      conversationId: 'convo-1',
      condition: 'ship it',
      budget,
    });

    await expect(
      methods.updateConversationGoal('user-1', 'convo-1', {
        status: 'whatever' as 'met',
      }),
    ).rejects.toThrow();
  });
});
