/**
 * Fork (snotra): the /goal turn end of a resumed turn (POST /agents/chat/resume).
 *
 * Same harness as the upstream `resume.spec.js` (copied, so that file stays
 * upstream's), with the goal service of `@librechat/api` replaced by a stub.
 */

const express = require('express');
const request = require('supertest');

const USER_ID = 'user-1';
const TENANT_ID = 'tenant-1';
const AGENT_ID = 'agent-abc';
const CONVO_ID = 'convo-123';
const ACTION_ID = 'action-xyz';
const RESPONSE_MSG_ID = 'resp-1';
const USER_MSG_ID = 'umsg-1';
const THREAD_PARENT_ID = 'thread-parent-1';

const mockHandleTurnStart = jest.fn();
const mockHandleTurnEnd = jest.fn();
/** A Redis lease cancellation during the resumed segment (`resumedPersistence().interrupted`). */
let mockRedisInterrupted = false;

const mockLogger = {
  debug: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
};

const mockJobStore = {
  getJob: jest.fn(),
  updateJob: jest.fn(),
};

const mockGenerationJobManager = {
  detachedAgentEventActionStoreMode: 'distributed',
  supportsDetachedAgentEventActions: true,
  getJob: jest.fn(),
  getJobStore: jest.fn(() => mockJobStore),
  getResumeState: jest.fn(),
  updateMetadata: jest.fn(),
  setContentParts: jest.fn(),
  /** Resume moves ownership and rebuilds armed interrupts from the durable queue. */
  rearmQueuedPreempts: jest.fn().mockResolvedValue(0),
  emitChunk: jest.fn(),
  emitDone: jest.fn(),
  emitError: jest.fn(),
  claimTerminalJob: jest.fn(),
  publishTerminalClaim: jest.fn(),
  finishTerminalJob: jest.fn(),
  completeJob: jest.fn(),
  abortJob: jest.fn(),
  beginProviderExecution: jest.fn(),
  markProviderExecutionDrained: jest.fn(),
  failPausePersistence: jest.fn(),
  expireApproval: jest.fn(),
  approvals: {
    resolve: jest.fn(),
    ownsPausePersistence: jest.fn(),
    finishPausePersistence: jest.fn(),
  },
};

const mockDeleteAgentCheckpoint = jest.fn();
const mockCaptureAgentCheckpointGeneration = jest.fn();
const mockDecrementPendingRequest = jest.fn();
const mockCheckAndIncrementPendingRequest = jest.fn();
const mockGetAgentCheckpointer = jest.fn();
const mockCheckpointGetTuple = jest.fn();

const mockSaveMessage = jest.fn();
const mockGetConvo = jest.fn();
const mockGetChatProject = jest.fn();
const mockGetMessages = jest.fn();
const mockGetFiles = jest.fn();
const mockGetProjectFiles = jest.fn();
const mockGetAgent = jest.fn();
const mockGetActions = jest.fn();
const mockGetUserMemories = jest.fn();
const mockGetRoleByName = jest.fn();
const mockCheckAccess = jest.fn();
const mockCheckPermission = jest.fn();
const mockDecryptMetadata = jest.fn();
const mockStampConvoLastResponse = jest.fn().mockResolvedValue(undefined);
const mockStampForcedRetention = jest.fn().mockResolvedValue(undefined);
const mockAddConvoToolApprovalAllows = jest.fn();
const mockSetConvoCodeApprovalMode = jest.fn();
const mockDisposeClient = jest.fn();
const mockGetMCPRequestContext = jest.fn();
const mockCleanupMCPRequestContextForReq = jest.fn();
const mockRecordScheduleOutcome = jest.fn();
const mockIsScheduleLive = jest.fn();
const mockClaimScheduleResume = jest.fn();
const mockReleaseScheduleResumeClaim = jest.fn();
const mockFinalizeScheduleResumeClaim = jest.fn();
const mockReleaseScheduleResumeFence = jest.fn();
const mockAcquireEventChildGenerationLease = jest.fn();
const mockReleaseEventChildLease = jest.fn();
const mockIsSubagentOwnerAdmissible = jest.fn();
const mockCompleteAgentEventActorLegacyTurn = jest.fn();
const mockGetAgentEventActorSnapshot = jest.fn();
const mockCommitAgentEventActorState = jest.fn();
const mockStoreAgentEventActorSuspension = jest.fn();
const mockClaimAgentEventActorSuspension = jest.fn();
const mockSettleAgentEventActorSuspension = jest.fn();
const mockRecordAgentEventActorReconciliation = jest.fn();
const mockResumeAgentEventActor = jest.fn();
const mockCreateAgentEventActorDetachedActionLifecycle = jest.fn();
const mockGetAgentTriggerDelivery = jest.fn();
const mockReserveAgentEventActorDetachedAction = jest.fn();
const mockMarkAgentEventActorDetachedActionRunning = jest.fn();
const mockSettleAgentEventActorDetachedAction = jest.fn();

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: mockLogger,
  createHandoffStore: jest.fn(),
}));

jest.mock('@librechat/api', () => ({
  ...jest.requireActual('@librechat/api'),
  createConversationGoalService: () => ({
    handleTurnStart: (...args) => mockHandleTurnStart(...args),
    handleTurnEnd: (...args) => mockHandleTurnEnd(...args),
  }),
  resumedPersistence: (signal, timeoutMs) => {
    const persistence = jest.requireActual('@librechat/api').resumedPersistence(signal, timeoutMs);
    return mockRedisInterrupted
      ? {
          ...persistence,
          interrupted: true,
          status: 'aborted',
          event: { aborted: true },
          outcome: () => ({ status: 'interrupted' }),
        }
      : persistence;
  },
  GenerationJobManager: mockGenerationJobManager,
  GENERATION_RECOVERY_FAILED_ERROR: 'generation_recovery_failed',
  captureAgentCheckpointGeneration: (...args) => mockCaptureAgentCheckpointGeneration(...args),
  deleteAgentCheckpoint: (...args) => mockDeleteAgentCheckpoint(...args),
  decrementPendingRequest: (...args) => mockDecrementPendingRequest(...args),
  checkAndIncrementPendingRequest: (...args) => mockCheckAndIncrementPendingRequest(...args),
  isSteerPreemptSupported: jest.fn(() => true),
  isSteerTerminalContinuationSupported: jest.fn(() => false),
  createMCPRuntimeRequestBody: ({ messageId, conversationId, parentMessageId }) => ({
    messageId,
    conversationId,
    parentMessageId,
  }),
  getAgentCheckpointer: (...args) => mockGetAgentCheckpointer(...args),
  checkAccess: (...args) => mockCheckAccess(...args),
  resumeAgentEventActor: (...args) => mockResumeAgentEventActor(...args),
  settleAgentEventActorHistoryTurn: (input, complete) => complete(input),
  createAgentEventActorDetachedActionLifecycle: (...args) =>
    mockCreateAgentEventActorDetachedActionLifecycle(...args),
}));

jest.mock('~/models', () => ({
  saveMessage: (...args) => mockSaveMessage(...args),
  stampForcedRetention: (...args) => mockStampForcedRetention(...args),
  getConvo: (...args) => mockGetConvo(...args),
  getChatProjectGrant: async (viewer, id) => {
    const project = await mockGetChatProject(viewer.id, id);
    return project && { project, owner: true, permissions: 15 };
  },
  getMessages: (...args) => mockGetMessages(...args),
  getFiles: (...args) => mockGetFiles(...args),
  getProjectFiles: (...args) => mockGetProjectFiles(...args),
  getAgent: (...args) => mockGetAgent(...args),
  getActions: (...args) => mockGetActions(...args),
  getUserMemories: (...args) => mockGetUserMemories(...args),
  getRoleByName: (...args) => mockGetRoleByName(...args),
  getAgentTriggerDelivery: (...args) => mockGetAgentTriggerDelivery(...args),
  isSubagentOwnerAdmissible: (...args) => mockIsSubagentOwnerAdmissible(...args),
  completeAgentEventActorLegacyTurn: (...args) => mockCompleteAgentEventActorLegacyTurn(...args),
  getAgentEventActorSnapshot: (...args) => mockGetAgentEventActorSnapshot(...args),
  commitAgentEventActorState: (...args) => mockCommitAgentEventActorState(...args),
  storeAgentEventActorSuspension: (...args) => mockStoreAgentEventActorSuspension(...args),
  claimAgentEventActorSuspension: (...args) => mockClaimAgentEventActorSuspension(...args),
  settleAgentEventActorSuspension: (...args) => mockSettleAgentEventActorSuspension(...args),
  recordAgentEventActorReconciliation: (...args) =>
    mockRecordAgentEventActorReconciliation(...args),
  reserveAgentEventActorDetachedAction: (...args) =>
    mockReserveAgentEventActorDetachedAction(...args),
  markAgentEventActorDetachedActionRunning: (...args) =>
    mockMarkAgentEventActorDetachedActionRunning(...args),
  settleAgentEventActorDetachedAction: (...args) =>
    mockSettleAgentEventActorDetachedAction(...args),
  stampConvoLastResponse: (...args) => mockStampConvoLastResponse(...args),
  addConvoToolApprovalAllows: (...args) => mockAddConvoToolApprovalAllows(...args),
  setConvoCodeApprovalMode: (...args) => mockSetConvoCodeApprovalMode(...args),
}));

jest.mock('~/server/services/Endpoints/agents/eventChildLease', () => ({
  acquireEventChildGenerationLease: (...args) => mockAcquireEventChildGenerationLease(...args),
}));

jest.mock('~/server/services/ActionService', () => ({
  decryptMetadata: (...args) => mockDecryptMetadata(...args),
}));

jest.mock('~/server/services/PermissionService', () => ({
  checkPermission: (...args) => mockCheckPermission(...args),
}));

jest.mock('~/server/services/Schedules', () => ({
  recordScheduleOutcome: (...args) => mockRecordScheduleOutcome(...args),
  claimScheduleResume: (...args) => mockClaimScheduleResume(...args),
  releaseScheduleResumeClaim: (...args) => mockReleaseScheduleResumeClaim(...args),
  finalizeScheduleResumeClaim: (...args) => mockFinalizeScheduleResumeClaim(...args),
  releaseScheduleResumeFence: (...args) => mockReleaseScheduleResumeFence(...args),
  isScheduleLive: (...args) => mockIsScheduleLive(...args),
}));

jest.mock('~/server/cleanup', () => ({
  disposeClient: (...args) => mockDisposeClient(...args),
}));

jest.mock('~/server/services/MCPRequestContext', () => ({
  getMCPRequestContext: (...args) => mockGetMCPRequestContext(...args),
  cleanupMCPRequestContextForReq: (...args) => mockCleanupMCPRequestContextForReq(...args),
}));

// Import after mocks
const { tenantStorage } = require('@librechat/data-schemas');
const ResumeAgentController = require('~/server/controllers/agents/resume');

/** Drain the microtask + immediate queues so the post-ACK continuation settles. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

/** A live, resolvable paused tool-approval job (single tool call `tc1`). */
function makeToolApprovalJob(overrides = {}) {
  const metaOverrides = overrides.metadata ?? {};
  const pendingOverrides = metaOverrides.pendingAction ?? {};
  return {
    status: 'requires_action',
    createdAt: 1000,
    abortController: new AbortController(),
    ...overrides,
    metadata: {
      userId: USER_ID,
      tenantId: TENANT_ID,
      agent_id: AGENT_ID,
      endpoint: 'agents',
      responseMessageId: RESPONSE_MSG_ID,
      sender: 'TestAgent',
      iconURL: 'https://example.com/icon.png',
      model: 'claude-test',
      isTemporary: false,
      userMessage: {
        messageId: USER_MSG_ID,
        parentMessageId: THREAD_PARENT_ID,
        text: 'please run the tool',
      },
      ...metaOverrides,
      pendingAction: {
        actionId: ACTION_ID,
        expiresAt: Date.now() + 60_000,
        payload: {
          type: 'tool_approval',
          action_requests: [{ tool_call_id: 'tc1' }],
          review_configs: [{ tool_call_id: 'tc1', allowed_decisions: ['approve', 'reject'] }],
        },
        ...pendingOverrides,
      },
    },
  };
}

/** A mock reconstructed client for the post-ACK path. */
function makeClient(overrides = {}) {
  return {
    sender: 'TestAgent',
    contentParts: [{ type: 'text', text: 'resumed answer' }],
    artifactPromises: [],
    pendingApproval: false,
    buildResponseMetadata: jest.fn(() => null),
    resumeCompletion: jest.fn().mockResolvedValue(undefined),
    seedContextMeta: jest.fn(),
    ...overrides,
  };
}

describe('ResumeAgentController, /goal turn end (fork snotra)', () => {
  let app;
  let mockInitializeClient;
  let mockAddTitle;
  let requestConfigOverrides;
  let requestStateOverrides;
  let endpointAgent;
  let settle;
  let settled;

  beforeEach(() => {
    jest.clearAllMocks();

    requestConfigOverrides = {};
    requestStateOverrides = {};
    mockCheckAndIncrementPendingRequest.mockResolvedValue({ allowed: true });
    mockDecrementPendingRequest.mockResolvedValue(undefined);
    mockDeleteAgentCheckpoint.mockResolvedValue(undefined);
    mockCaptureAgentCheckpointGeneration.mockResolvedValue({
      threadId: CONVO_ID,
      checkpointIds: ['checkpoint-old'],
    });
    mockCleanupMCPRequestContextForReq.mockResolvedValue(undefined);
    mockSaveMessage.mockResolvedValue({});
    mockGetConvo.mockResolvedValue(null);
    mockGetChatProject.mockResolvedValue(null);
    mockGetMessages.mockResolvedValue([]);
    mockGetFiles.mockResolvedValue([]);
    mockGetProjectFiles.mockResolvedValue([]);
    mockGetAgent.mockResolvedValue(null);
    mockGetActions.mockResolvedValue([]);
    mockGetUserMemories.mockResolvedValue([]);
    mockGetRoleByName.mockResolvedValue(null);
    mockCheckAccess.mockResolvedValue(true);
    mockCheckPermission.mockResolvedValue(true);
    mockDecryptMetadata.mockImplementation(async (metadata) => metadata);
    mockCheckpointGetTuple.mockResolvedValue({
      checkpoint: { channel_values: { messages: [] } },
    });
    mockGetAgentCheckpointer.mockResolvedValue({ getTuple: mockCheckpointGetTuple });
    mockJobStore.getJob.mockResolvedValue({
      createdAt: 1000,
      tokenUsage: null,
      contextUsage: null,
    });
    mockJobStore.updateJob.mockResolvedValue(undefined);
    mockGenerationJobManager.getResumeState.mockResolvedValue({ aggregatedContent: [] });
    mockGenerationJobManager.updateMetadata.mockResolvedValue(undefined);
    mockGenerationJobManager.emitDone.mockResolvedValue(undefined);
    mockGenerationJobManager.emitError.mockResolvedValue(undefined);
    mockGenerationJobManager.emitChunk.mockResolvedValue(undefined);
    mockGenerationJobManager.claimTerminalJob.mockResolvedValue({
      streamId: CONVO_ID,
      createdAt: 1000,
      status: 'complete',
      persistencePending: true,
      drainedSteers: [],
    });
    mockGenerationJobManager.publishTerminalClaim.mockImplementation(
      async (_claim, finalEvent) => ({
        finalEvent: finalEvent ?? {
          final: true,
          reconcile: true,
          reconcileReason: 'terminal_payload_missing',
          terminalStatus: 'error',
        },
        persistenceFailed: finalEvent == null,
      }),
    );
    mockGenerationJobManager.finishTerminalJob.mockResolvedValue(undefined);
    mockGenerationJobManager.completeJob.mockResolvedValue(true);
    mockGenerationJobManager.abortJob.mockResolvedValue({ success: true });
    mockGenerationJobManager.beginProviderExecution.mockResolvedValue(true);
    mockGenerationJobManager.markProviderExecutionDrained.mockResolvedValue(true);
    mockGenerationJobManager.failPausePersistence.mockResolvedValue(true);
    mockGenerationJobManager.isRedis = true;
    mockGenerationJobManager.detachedAgentEventActionStoreMode = 'distributed';
    mockGenerationJobManager.supportsDetachedAgentEventActions = true;
    mockGenerationJobManager.persistAgentEventDetachedTerminalEvidence = jest
      .fn()
      .mockResolvedValue(true);
    mockGenerationJobManager.retryTerminalHostAction = jest.fn().mockResolvedValue(undefined);
    mockGenerationJobManager.approvals.resolve.mockResolvedValue(true);
    mockGenerationJobManager.approvals.ownsPausePersistence.mockResolvedValue(true);
    mockGenerationJobManager.approvals.finishPausePersistence.mockResolvedValue(true);
    mockRecordScheduleOutcome.mockResolvedValue(true);
    mockIsScheduleLive.mockResolvedValue(true);
    mockClaimScheduleResume.mockResolvedValue({
      capacitySlot: 0,
      claimToken: 'resume-token',
      leaseBy: 'resume:resume-token',
    });
    mockReleaseScheduleResumeClaim.mockResolvedValue(true);
    mockFinalizeScheduleResumeClaim.mockResolvedValue(true);
    mockReleaseScheduleResumeFence.mockResolvedValue(undefined);
    mockAcquireEventChildGenerationLease.mockResolvedValue(mockReleaseEventChildLease);
    mockReleaseEventChildLease.mockResolvedValue(undefined);
    mockIsSubagentOwnerAdmissible.mockResolvedValue(true);
    mockCompleteAgentEventActorLegacyTurn.mockResolvedValue(true);
    mockGetAgentEventActorSnapshot.mockResolvedValue(undefined);
    mockCommitAgentEventActorState.mockResolvedValue({ status: 'committed' });
    mockStoreAgentEventActorSuspension.mockResolvedValue({ status: 'stored' });
    mockClaimAgentEventActorSuspension.mockResolvedValue({ status: 'claimed' });
    mockSettleAgentEventActorSuspension.mockResolvedValue({ status: 'settled' });
    mockRecordAgentEventActorReconciliation.mockResolvedValue(true);
    mockGetAgentTriggerDelivery.mockResolvedValue(undefined);
    mockCreateAgentEventActorDetachedActionLifecycle.mockReturnValue(undefined);
    mockSetConvoCodeApprovalMode.mockResolvedValue(undefined);
    endpointAgent = {
      _id: 'mongo-agent-abc',
      id: AGENT_ID,
      provider: 'openAI',
      model: 'gpt-test',
      instructions: 'Help the user.',
      model_parameters: {},
      tools: [],
      edges: [],
    };

    // `decrementPendingRequest` runs in the controller's `finally` on every
    // post-ACK path, so resolving on it signals the async continuation is done.
    settled = new Promise((resolve) => {
      settle = resolve;
    });
    mockDecrementPendingRequest.mockImplementation(async () => {
      settle();
    });

    mockAddTitle = jest.fn().mockResolvedValue(undefined);
    mockInitializeClient = jest.fn(async () => {
      return { client: makeClient(), userMCPAuthMap: { server1: { token: 't' } } };
    });

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: USER_ID, tenantId: TENANT_ID, role: 'USER' };
      req.config = {
        endpoints: { agents: { checkpointer: { type: 'mongo' } } },
        interfaceConfig: {},
        ...requestConfigOverrides,
      };
      req.body.endpointOption = {
        endpoint: 'agents',
        agent_id: AGENT_ID,
        model_parameters: {},
        agent: Promise.resolve(endpointAgent),
      };
      Object.assign(req, requestStateOverrides);
      const { tenantStorage } = require('@librechat/data-schemas');
      tenantStorage.run({ userId: req.user.id, tenantId: req.user.tenantId }, next);
    });
    app.post('/api/agents/chat/resume', (req, res, next) =>
      tenantStorage.run({ userId: USER_ID, tenantId: TENANT_ID }, () =>
        ResumeAgentController(req, res, next, mockInitializeClient, mockAddTitle),
      ),
    );
  });

  const post = (body) => request(app).post('/api/agents/chat/resume').send(body);

  const approveBody = (extra = {}) => ({
    conversationId: CONVO_ID,
    actionId: ACTION_ID,
    agent_id: AGENT_ID,
    endpoint: 'agents',
    decisions: [{ tool_call_id: 'tc1', decision: 'approve' }],
    ...extra,
  });

  const goalConfig = { snotra: { goal: { evaluator: { endpoint: 'Box', model: 'qwen' } } } };

  beforeEach(() => {
    mockRedisInterrupted = false;
    mockHandleTurnStart.mockResolvedValue(undefined);
    mockHandleTurnEnd.mockResolvedValue(undefined);
    requestConfigOverrides = { config: goalConfig };
  });

  const resumeToTheEnd = async () => {
    mockGenerationJobManager.getJob.mockResolvedValue(makeToolApprovalJob());
    const res = await post(approveBody());
    expect(res.status).toBe(200);
    await settled;
    await flush();
  };

  it('reports a completed resumed turn to the goal service', async () => {
    await resumeToTheEnd();

    expect(mockHandleTurnEnd).toHaveBeenCalledTimes(1);
    expect(mockHandleTurnEnd).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: CONVO_ID,
        responseMessageId: RESPONSE_MSG_ID,
        userText: 'please run the tool',
        outcome: 'completed',
      }),
    );
  });

  it('reports a resumed turn cut by a Redis interruption as aborted, never as completed', async () => {
    mockRedisInterrupted = true;

    await resumeToTheEnd();

    expect(mockSaveMessage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ unfinished: true }),
      expect.anything(),
    );
    expect(mockHandleTurnEnd).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'aborted' }));
  });

  it('keeps the resumed turn a success when the goal service throws at once', async () => {
    mockHandleTurnEnd.mockImplementation(() => {
      throw new Error('goal service broke');
    });

    await resumeToTheEnd();

    expect(mockHandleTurnEnd).toHaveBeenCalledTimes(1);
    expect(mockGenerationJobManager.publishTerminalClaim).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ final: true }),
    );
    expect(mockGenerationJobManager.publishTerminalClaim).toHaveBeenCalledTimes(1);
    expect(mockGenerationJobManager.emitError).not.toHaveBeenCalled();
    expect(mockLogger.error).toHaveBeenCalledWith(
      '[goal] Turn end handling failed',
      expect.any(Error),
    );
    expect(mockGenerationJobManager.finishTerminalJob).toHaveBeenCalledTimes(1);
    expect(mockDeleteAgentCheckpoint).toHaveBeenCalled();
  });

  it('never calls the goal service when the yaml has no snotra.goal block', async () => {
    requestConfigOverrides = {};

    await resumeToTheEnd();

    expect(mockHandleTurnEnd).not.toHaveBeenCalled();
  });
});
