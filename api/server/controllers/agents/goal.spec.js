const mockGoalService = { getGoal: jest.fn(), clearGoal: jest.fn() };
jest.mock('~/server/services/Agents/goals', () => ({
  getGoalService: () => mockGoalService,
}));

const goalService = mockGoalService;
const { interceptGoalCommand, GoalStatusController, GoalClearController } = require('./goal');

const enabled = { config: { snotra: { goal: { evaluator: { endpoint: 'Box', model: 'qwen' } } } } };
const stored = {
  user: 'user-1',
  conversationId: 'convo-1',
  condition: 'all tests pass',
  status: 'active',
  startedAt: new Date('2026-12-21T10:00:00Z'),
  relaunches: 2,
  pendingRelaunch: 2,
  turnsWithoutTool: 0,
  budget: { maxRelaunches: 50, maxDurationMs: 1000, maxTurnsWithoutTool: 3 },
  lastVerdict: { verdict: 'not_yet', reason: 'tests fail', at: new Date('2026-12-21T10:05:00Z') },
};

const response = () => {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
};

describe('interceptGoalCommand', () => {
  beforeEach(() => {
    goalService.getGoal.mockResolvedValue(stored);
    goalService.clearGoal.mockResolvedValue({ ...stored, status: 'cleared' });
  });

  it('answers /goal with the goal of the conversation and starts no turn', async () => {
    const req = {
      user: { id: 'user-1' },
      config: enabled,
      body: { text: '/goal', conversationId: 'convo-1' },
    };
    const res = response();
    const next = jest.fn();

    await interceptGoalCommand(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(goalService.getGoal).toHaveBeenCalledWith('user-1', 'convo-1');
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      goalCommand: 'status',
      goal: {
        conversationId: 'convo-1',
        condition: 'all tests pass',
        status: 'active',
        startedAt: stored.startedAt,
        relaunches: 2,
        maxRelaunches: 50,
        pendingRelaunch: 2,
        lastVerdict: stored.lastVerdict,
      },
    });
  });

  it('clears the goal on /goal clear', async () => {
    const req = {
      user: { id: 'user-1' },
      config: enabled,
      body: { text: '/goal clear', conversationId: 'convo-1' },
    };
    const res = response();

    await interceptGoalCommand(req, res, jest.fn());

    expect(goalService.clearGoal).toHaveBeenCalledWith('user-1', 'convo-1');
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        goalCommand: 'clear',
        goal: expect.objectContaining({ status: 'cleared' }),
      }),
    );
  });

  it('answers no goal for a conversation not created yet', async () => {
    const req = {
      user: { id: 'user-1' },
      config: enabled,
      body: { text: '/goal', conversationId: 'new' },
    };
    const res = response();

    await interceptGoalCommand(req, res, jest.fn());

    expect(goalService.getGoal).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ goalCommand: 'status', goal: null });
  });

  it('lets /goal <condition>, other text and a deployment without goals or with them off through', async () => {
    for (const req of [
      {
        user: { id: 'user-1' },
        config: enabled,
        body: { text: '/goal ship it', conversationId: 'c' },
      },
      { user: { id: 'user-1' }, config: enabled, body: { text: 'hello', conversationId: 'c' } },
      { user: { id: 'user-1' }, config: {}, body: { text: '/goal clear', conversationId: 'c' } },
      {
        user: { id: 'user-1' },
        config: { config: { snotra: { goal: { ...enabled.config.snotra.goal, enabled: false } } } },
        body: { text: '/goal clear', conversationId: 'c' },
      },
    ]) {
      const next = jest.fn();
      const res = response();
      await interceptGoalCommand(req, res, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(res.json).not.toHaveBeenCalled();
    }
    expect(goalService.clearGoal).not.toHaveBeenCalled();
  });
});

describe('goal routes', () => {
  it('reads and clears the goal of the signed-in person', async () => {
    goalService.getGoal.mockResolvedValue(null);
    goalService.clearGoal.mockResolvedValue(null);
    const req = { user: { id: 'user-1' }, params: { conversationId: 'convo-1' } };

    const read = response();
    await GoalStatusController(req, read);
    expect(goalService.getGoal).toHaveBeenCalledWith('user-1', 'convo-1');
    expect(read.json).toHaveBeenCalledWith({ goal: null });

    const cleared = response();
    await GoalClearController(req, cleared);
    expect(goalService.clearGoal).toHaveBeenCalledWith('user-1', 'convo-1');
    expect(cleared.json).toHaveBeenCalledWith({ goal: null });
  });

  it('hides a store failure behind a code', async () => {
    goalService.getGoal.mockRejectedValue(new Error('mongo down'));
    const res = response();
    await GoalStatusController({ user: { id: 'u' }, params: { conversationId: 'c' } }, res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ code: 'GOAL_READ_FAILED' });
  });
});
