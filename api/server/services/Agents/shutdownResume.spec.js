const mockAdapter = jest.fn(async () => ({ status: 'settled' }));
const mockCreateShutdownResumeAdapter = jest.fn(() => mockAdapter);
const mockRegisterShutdownResumeDeposit = jest.fn();
const mockGenerationJobManager = {
  getJob: jest.fn(async () => null),
  listOwnedActiveJobs: jest.fn(async () => []),
  ownedJobsDrainedAtShutdown: false,
};
const mockGetAppConfig = jest.fn();

jest.mock('@librechat/api', () => ({
  createShutdownResumeAdapter: (...args) => mockCreateShutdownResumeAdapter(...args),
  registerShutdownResumeDeposit: (...args) => mockRegisterShutdownResumeDeposit(...args),
  GenerationJobManager: mockGenerationJobManager,
}));
jest.mock('~/models', () => ({
  getMessages: jest.fn(),
  updateMessage: jest.fn(),
  expediteAgentTriggerDeliveries: jest.fn(),
}));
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
    mockGetAppConfig.mockResolvedValue({ config: { snotra: { shutdownResume: setting } } });
    const { prepareShutdownResume } = require('./shutdownResume');
    await prepareShutdownResume({}, {});
    const [deps] = mockCreateShutdownResumeAdapter.mock.calls[0];

    await expect(deps.getConfig()).resolves.toEqual(setting);
    expect(mockGetAppConfig).toHaveBeenCalledWith({ baseOnly: true });
    mockGetAppConfig.mockResolvedValue({ config: {} });
    await expect(deps.getConfig()).resolves.toBeUndefined();
  });

  it('fills the defaults of a block written short, as the yaml is kept as written', async () => {
    // The loaded config keeps librechat.yaml as written, without the schema defaults: an empty
    // block would otherwise leave maxConsecutive undefined, and a cut resume resumed forever.
    mockGetAppConfig.mockResolvedValue({ config: { snotra: { shutdownResume: {} } } });
    const { prepareShutdownResume, registerShutdownResume } = require('./shutdownResume');
    await prepareShutdownResume({}, {});
    const [adapterDeps] = mockCreateShutdownResumeAdapter.mock.calls[0];
    const filled = { enabled: true, maxAgeMs: 1_800_000, maxConsecutive: 1 };
    await expect(adapterDeps.getConfig()).resolves.toEqual(filled);

    registerShutdownResume({
      appConfig: { config: { snotra: { shutdownResume: { maxConsecutive: 2 } } } },
      enqueue: jest.fn(),
    });
    const [depositDeps] = mockRegisterShutdownResumeDeposit.mock.calls[0];
    expect(depositDeps.getConfig()).toEqual({ ...filled, maxConsecutive: 2 });
  });

  it('registers the shutdown deposit with the startup setting, the owned jobs and the queue', async () => {
    const enqueue = jest.fn();
    const { registerShutdownResume } = require('./shutdownResume');

    registerShutdownResume({
      appConfig: { config: { snotra: { shutdownResume: setting } } },
      enqueue,
    });

    const [deps] = mockRegisterShutdownResumeDeposit.mock.calls[0];
    expect(deps.getConfig()).toEqual(setting);
    expect(deps.enqueue).toBe(enqueue);
    await deps.listOwnedActiveJobs();
    expect(mockGenerationJobManager.listOwnedActiveJobs).toHaveBeenCalledTimes(1);

    registerShutdownResume({ appConfig: undefined, enqueue });
    expect(mockRegisterShutdownResumeDeposit.mock.calls[1][0].getConfig()).toBeUndefined();
  });

  it('releases the resumes early through the queue, once every owned generation drained', () => {
    const { registerShutdownResume } = require('./shutdownResume');
    registerShutdownResume({ appConfig: undefined, enqueue: jest.fn() });
    const [deps] = mockRegisterShutdownResumeDeposit.mock.calls[0];

    expect(deps.expedite).toBe(require('~/models').expediteAgentTriggerDeliveries);
    expect(deps.ownedJobsDrained()).toBe(false);
    mockGenerationJobManager.ownedJobsDrainedAtShutdown = true;
    expect(deps.ownedJobsDrained()).toBe(true);
  });
});
