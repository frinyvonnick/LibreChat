const mockAdapter = jest.fn(async () => ({ status: 'settled' }));
const mockCreateShutdownResumeAdapter = jest.fn(() => mockAdapter);
const mockRegisterShutdownResumeDeposit = jest.fn();
const mockGenerationJobManager = {
  getJob: jest.fn(async () => null),
  listOwnedActiveJobs: jest.fn(async () => []),
};
const mockGetAppConfig = jest.fn();

jest.mock('@librechat/api', () => ({
  createShutdownResumeAdapter: (...args) => mockCreateShutdownResumeAdapter(...args),
  registerShutdownResumeDeposit: (...args) => mockRegisterShutdownResumeDeposit(...args),
  GenerationJobManager: mockGenerationJobManager,
}));
jest.mock('~/models', () => ({ getMessages: jest.fn(), updateMessage: jest.fn() }));
jest.mock('~/server/services/Config', () => ({
  getAppConfig: (...args) => mockGetAppConfig(...args),
}));

const setting = { enabled: true, maxAgeMs: 1_800_000, maxConsecutive: 1 };

describe('shutdown resume composition (fork snotra)', () => {
  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
  });

  it('builds the adapter once, on first use, from the models and the generation jobs', async () => {
    const { prepareShutdownResume } = require('./shutdownResume');
    expect(mockCreateShutdownResumeAdapter).not.toHaveBeenCalled();

    await prepareShutdownResume({ envelope: 1 }, { idempotencyKey: 'a' });
    await prepareShutdownResume({ envelope: 2 }, { idempotencyKey: 'b' });

    expect(mockCreateShutdownResumeAdapter).toHaveBeenCalledTimes(1);
    expect(mockAdapter).toHaveBeenNthCalledWith(2, { envelope: 2 }, { idempotencyKey: 'b' });
    const [deps] = mockCreateShutdownResumeAdapter.mock.calls[0];
    expect(deps.methods).toBe(require('~/models'));
    await deps.getGenerationJob('conversation-1');
    expect(mockGenerationJobManager.getJob).toHaveBeenCalledWith('conversation-1');
  });

  it('reads the setting of the instance that delivers the resume', async () => {
    mockGetAppConfig.mockResolvedValue({ endpoints: { agents: { shutdownResume: setting } } });
    const { prepareShutdownResume } = require('./shutdownResume');
    await prepareShutdownResume({}, {});
    const [deps] = mockCreateShutdownResumeAdapter.mock.calls[0];

    await expect(deps.getConfig()).resolves.toBe(setting);
    expect(mockGetAppConfig).toHaveBeenCalledWith({ baseOnly: true });
    mockGetAppConfig.mockResolvedValue({ endpoints: { agents: {} } });
    await expect(deps.getConfig()).resolves.toBeUndefined();
  });

  it('registers the shutdown deposit with the startup setting, the owned jobs and the queue', async () => {
    const enqueue = jest.fn();
    const { registerShutdownResume } = require('./shutdownResume');

    registerShutdownResume({
      appConfig: { endpoints: { agents: { shutdownResume: setting } } },
      enqueue,
    });

    const [deps] = mockRegisterShutdownResumeDeposit.mock.calls[0];
    expect(deps.getConfig()).toBe(setting);
    expect(deps.enqueue).toBe(enqueue);
    await deps.listOwnedActiveJobs();
    expect(mockGenerationJobManager.listOwnedActiveJobs).toHaveBeenCalledTimes(1);

    registerShutdownResume({ appConfig: undefined, enqueue });
    expect(mockRegisterShutdownResumeDeposit.mock.calls[1][0].getConfig()).toBeUndefined();
  });
});
