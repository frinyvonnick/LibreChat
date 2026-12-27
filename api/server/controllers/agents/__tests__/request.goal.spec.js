/**
 * Fork (snotra): the /goal calls of a chat turn (ResumableAgentController).
 *
 * Same harness as the upstream `request.resumeMetadata.spec.js` (copied, so
 * that file stays upstream's), with the two goal notifications replaced by
 * spies: the turn start, and the turn end with its outcome. The turn start, which
 * runs inside the detached generation, also shows the trace baggage of that
 * generation (turn correlation).
 */

const { EventEmitter } = require('events');

const mockLogger = {
  debug: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
};

const mockGenerationJobManager = {
  isRedis: false,
  detachedAgentEventActionStoreMode: 'process_local',
  supportsDetachedAgentEventActions: true,
  createJob: jest.fn(),
  getJob: jest.fn(),
  emitError: jest.fn(),
  emitChunk: jest.fn(),
  emitDone: jest.fn(),
  claimTerminalJob: jest.fn(),
  publishTerminalClaim: jest.fn(),
  finishTerminalJob: jest.fn(),
  completeJob: jest.fn(),
  beginProviderExecution: jest.fn(),
  markProviderExecutionDrained: jest.fn(),
  failPausePersistence: jest.fn(),
  getResumeState: jest.fn(),
  getJobStore: jest.fn(),
  updateMetadata: jest.fn(),
  persistAgentEventDetachedTerminalEvidence: jest.fn(),
  claimGeneration: jest.fn(),
  resumeClaimedGeneration: jest.fn(),
  takeoverGeneration: jest.fn(),
  releaseGeneration: jest.fn(),
  hasJob: jest.fn(),
  approvals: {
    ownsPausePersistence: jest.fn(),
    finishPausePersistence: jest.fn(),
  },
  steering: {
    closeAndDrain: jest.fn(),
    park: jest.fn(),
    consumeRecovered: jest.fn(),
  },
};

const DEFAULT_OWNED_CLAIM = Object.freeze({
  streamId: 'conversation-123',
  conversationId: 'conversation-123',
  claimedAt: 100,
  claimToken: 'claim-token',
});

function wonGenerationClaim(overrides = {}) {
  return { claimed: true, existing: { ...DEFAULT_OWNED_CLAIM, ...overrides } };
}

const mockCheckAndIncrementPendingRequest = jest.fn();
const mockGetFailedTurnTraceFields = jest.fn();
const mockDecrementPendingRequest = jest.fn();
const mockGetViolationInfo = jest.fn(() => ({
  type: 'concurrent',
  limit: 2,
  pendingRequests: 3,
  score: 1,
}));
const mockFilterPersistableAbortContent = jest.fn((content) =>
  content.filter((part) => part?.type !== 'tool_call'),
);
const mockGetConvo = jest.fn();
const mockGetChatProject = jest.fn();
const mockGetFiles = jest.fn();
const mockGetMessages = jest.fn();
const mockStampConvoLastResponse = jest.fn().mockResolvedValue(undefined);
const mockSaveMessage = jest.fn();
const mockGetPersistedPrivateTextId = jest.fn();
const mockSaveConvo = jest.fn();
const mockAppendConvoMessageReference = jest.fn();
const mockIsAgentTriggerPrincipalActive = jest.fn();
jest.mock('~/server/services/ChannelAuthority', () => {
  throw new Error('Ordinary chat must not import channel Responses authority');
});
const mockIsSubagentOwnerAdmissible = jest.fn();
const mockAcquireEventChildGenerationLease = jest.fn();
const mockIsScheduleFireRequest = jest.fn();
const mockExemptFromConcurrencyLimiter = jest.fn();
const mockRecordScheduleOutcome = jest.fn();
const mockIsScheduleLive = jest.fn();
const mockDeleteAgentCheckpoint = jest.fn();
const mockSettleAgentQueuedTurnExecutionAdmission = jest.fn();
const mockVerifyAgentQueuedTurnExecutionAdmission = jest.fn();
const mockExecuteAgentEventActor = jest.fn();
const mockResumeAgentEventActor = jest.fn();
const mockCreateAgentEventActorTurn = jest.fn((input, dependencies) => {
  let historyToken;
  let historyOwner;
  return {
    run: async () => {
      if (input.strategy === 'checkpoint') {
        const result =
          input.checkpoint.kind === 'resume'
            ? await mockResumeAgentEventActor(input.checkpoint.input, dependencies.actor)
            : await mockExecuteAgentEventActor(input.checkpoint.input, dependencies.actor);
        return { adapter: 'checkpoint', ...result };
      }
      const token = 'event-actor-history-token';
      const acquired = await dependencies.history.begin({ ...input.history.owner, token });
      if (!acquired) {
        throw Object.assign(new Error('The event actor is temporarily unavailable'), {
          code: 'EVENT_ACTOR_NOT_READY',
          status: 409,
        });
      }
      historyToken = token;
      historyOwner = input.history.owner;
      try {
        await input.history.persistToken(token);
      } catch (error) {
        historyToken = undefined;
        historyOwner = undefined;
        await dependencies.history.complete({ ...input.history.owner, token });
        throw error;
      }
      return { adapter: 'history', value: await input.history.invoke() };
    },
    historyPersisted: async () => {
      if (historyToken == null) {
        return;
      }
      const token = historyToken;
      historyToken = undefined;
      await dependencies.history.complete({ ...historyOwner, token });
    },
  };
});
const mockCreateAgentEventActorDetachedActionLifecycle = jest.fn(() => undefined);
const mockFindAgentEventAppliedAction = jest.fn();
const mockResolveAgentTurnExecutionPlan = jest.fn((input) => {
  let origin = 'user';
  if (input.isSchedule) {
    origin = 'schedule';
  } else if (input.isEvent || input.event) {
    origin = 'event';
  }
  const checkpointCompatible =
    input.event?.binding != null &&
    input.event?.expectedAction != null &&
    input.checkpointerType !== 'memory' &&
    (!input.canPause || input.durableEventActorSuspensions);
  let strategy = 'history';
  if (input.isNewConversation) {
    strategy = 'fresh';
  } else if (checkpointCompatible) {
    strategy = 'checkpoint';
  }
  return {
    origin,
    strategy,
    conversationId: input.conversationId,
    parentMessageId: input.parentMessageId,
    canPause: input.canPause,
    expectedAction: input.event?.expectedAction,
    binding: input.event?.binding,
  };
});
/** Faithful stand-in for the graph-context action recorder: first observed
 * tool end with a name becomes the receipt. Matching fences are unit-tested
 * against the real implementation in packages/api. */
const mockCreateAgentEventActionRecorder = jest.fn(() => {
  let receipt;
  return {
    observeToolEnd: (data) => {
      if (receipt == null && data?.output?.name != null) {
        receipt = {
          toolName: data.output.name,
          ...(data.output.tool_call_id == null ? {} : { toolCallId: data.output.tool_call_id }),
        };
      }
    },
    read: () => receipt,
  };
});
const mockGetAgentEventActorSnapshot = jest.fn();
const mockCommitAgentEventActorState = jest.fn();
const mockBeginAgentEventActorLegacyTurn = jest.fn();
const mockCompleteAgentEventActorLegacyTurn = jest.fn();
const mockRecordAgentEventActorReconciliation = jest.fn();
const mockResolveAgentEventActorReconciliation = jest.fn();
const mockClearAgentEventActorReconciliation = jest.fn();
const mockAdmitAgentEventActorAction = jest.fn();
const mockReleaseAgentEventActorAction = jest.fn();
const mockHasAgentEventActorActionAdmission = jest.fn();
const mockGetAgentEventActorReceipt = jest.fn();
const mockGetAgentEventActorDetachedAction = jest.fn();
const mockClaimAgentEventActorSuspension = jest.fn();
const mockSettleAgentEventActorSuspension = jest.fn();
const mockStartupTelemetry = {
  mark: jest.fn(),
  setStreamId: jest.fn(),
  recordGenerationEvent: jest.fn(),
  end: jest.fn(),
};
const mockGetAgentStartupTelemetry = jest.fn(() => mockStartupTelemetry);
const mockAcceptAgentStartupTelemetry = jest.fn();
let mockMCPContexts = new WeakMap();

const mockCreateMCPRequestContext = jest.fn(() => ({
  connections: new Map(),
  pending: new Map(),
  cleanupStarted: false,
  cleanupOnResponse: false,
  responseCleanupAttached: false,
}));
const mockGetMCPRequestContext = jest.fn((req) => {
  if (!req) {
    return undefined;
  }

  let context = mockMCPContexts.get(req);
  if (!context) {
    context = mockCreateMCPRequestContext();
    mockMCPContexts.set(req, context);
  }

  return context.cleanupStarted ? undefined : context;
});
const mockCleanupMCPRequestContext = jest.fn(async (context) => {
  if (!context || context.cleanupStarted) {
    return;
  }

  context.cleanupStarted = true;
  const connections = new Set(context.connections.values());
  const settled = await Promise.allSettled(context.pending.values());
  for (const result of settled) {
    if (result.status === 'fulfilled' && result.value) {
      connections.add(result.value);
    }
  }

  await Promise.allSettled(Array.from(connections).map((connection) => connection.disconnect?.()));
  context.connections.clear();
  context.pending.clear();
});
const mockCleanupMCPRequestContextForReq = jest.fn(async (req) => {
  const context = mockMCPContexts.get(req);
  if (!context) {
    return;
  }

  try {
    await mockCleanupMCPRequestContext(context);
  } finally {
    mockMCPContexts.delete(req);
  }
});

jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: mockLogger,
}));

jest.mock('@librechat/api', () => ({
  bindViolationReporter: jest.requireActual('@librechat/api').bindViolationReporter,
  classifyTurnFailure: jest.requireActual('@librechat/api').classifyTurnFailure,
  isTriggered: jest.requireActual('@librechat/api').isTriggered,
  readTurnKind: jest.requireActual('@librechat/api').readTurnKind,
  isManualFire: jest.requireActual('@librechat/api').isManualFire,
  readEventBinding: jest.requireActual('@librechat/api').readEventBinding,
  readChatTurnState: jest.requireActual('@librechat/api').readChatTurnState,
  updateChatTurnState: jest.requireActual('@librechat/api').updateChatTurnState,
  isConcurrencyExempt: jest.requireActual('@librechat/api').isConcurrencyExempt,
  createScheduleDispatch: jest.requireActual('@librechat/api').createScheduleDispatch,
  createFixedOccurrenceWriter: jest.requireActual('@librechat/api').createFixedOccurrenceWriter,
  admitFixedOccurrence: jest.requireActual('@librechat/api').admitFixedOccurrence,
  bindFixedOccurrence: jest.requireActual('@librechat/api').bindFixedOccurrence,
  canSettleScheduleInitialization:
    jest.requireActual('@librechat/api').canSettleScheduleInitialization,
  loadFixedOccurrence: jest.requireActual('@librechat/api').loadFixedOccurrence,
  beginOrdinaryTurn: jest.requireActual('@librechat/api').beginOrdinaryTurn,
  sendEarlyGenerationStarted: jest.requireActual('@librechat/api').sendEarlyGenerationStarted,
  publishHandoffTerminal: jest.requireActual('@librechat/api').publishHandoffTerminal,
  checkHandoffRequest: (...args) =>
    jest.requireActual('@librechat/api').checkHandoffRequest(...args),
  createHandoffTurn: (...args) => jest.requireActual('@librechat/api').createHandoffTurn(...args),
  handoffFailureWriter: (...args) =>
    jest.requireActual('@librechat/api').handoffFailureWriter(...args),
  assistantBatchJob: (...args) => jest.requireActual('@librechat/api').assistantBatchJob(...args),
  partialAssistantFields: (...args) =>
    jest.requireActual('@librechat/api').partialAssistantFields(...args),
  projectsAccessFor: () => async () => true,
  requestProjectReader: (...args) =>
    jest.requireActual('@librechat/api').requestProjectReader(...args),
  toEphemeralRun: (...args) => jest.requireActual('@librechat/api').toEphemeralRun(...args),
  completedOutcome: (...args) => jest.requireActual('@librechat/api').completedOutcome(...args),
  getTrustedNewConversationId: (...args) =>
    jest.requireActual('@librechat/api').getTrustedNewConversationId(...args),
  buildGenerationStartedResponse: (...args) =>
    jest.requireActual('@librechat/api').buildGenerationStartedResponse(...args),
  describeCreatedTurn: (...args) =>
    jest.requireActual('@librechat/api').describeCreatedTurn(...args),
  admitTurnTitle: (...args) => jest.requireActual('@librechat/api').admitTurnTitle(...args),
  getPreliminaryResponseMessageId: jest.requireActual(
    '../../../../../packages/api/src/utils/message',
  ).getPreliminaryResponseMessageId,
  savePrivateTextMessage: (save, _req, ...args) => save(...args),
  authorizeAssistantFailureContent: (...args) =>
    jest.requireActual('@librechat/api').authorizeAssistantFailureContent(...args),
  persistPausedUserMessage: (...args) =>
    jest.requireActual('@librechat/api').persistPausedUserMessage(...args),
  saveTerminalUserMessage: ({ saveMessage }, _req, _edited, ...args) => saveMessage(...args),
  getTurnSaveMetadata: jest.requireActual('@librechat/api').getTurnSaveMetadata,
  withInputModel: jest.requireActual('@librechat/api').withInputModel,
  inputForStream: jest.requireActual('@librechat/api').inputForStream,
  savePrivateTextErrorTurn: (...args) =>
    jest.requireActual('@librechat/api').savePrivateTextErrorTurn(...args),
  getUserFacingGenerationError: (...args) =>
    jest.requireActual('@librechat/api').getUserFacingGenerationError(...args),
  stampPreliminaryPrivateTextMessage: (_req, message) => message,
  getSteerRecoveryFailure: jest.requireActual(
    '../../../../../packages/api/src/stream/SteerRecovery',
  ).getSteerRecoveryFailure,
  getAgentErrorMetadata: (...args) =>
    jest.requireActual('@librechat/api').getAgentErrorMetadata(...args),
  applyForcedTemporaryRequest: jest.fn(),
  settleStoppedTurn: (...args) => jest.requireActual('@librechat/api').settleStoppedTurn(...args),
  resolveResumableRetention: jest.requireActual('@librechat/api').resolveResumableRetention,
  planDisconnectSnapshot: (...args) =>
    jest.requireActual('@librechat/api').planDisconnectSnapshot(...args),
  createDisconnectSnapshotQueue: (...args) =>
    jest.requireActual('@librechat/api').createDisconnectSnapshotQueue(...args),
  announceDisconnectSnapshot: (...args) =>
    jest.requireActual('@librechat/api').announceDisconnectSnapshot(...args),
  settleExistingRowsBeforeErrorTurn: (...args) =>
    jest.requireActual('@librechat/api').settleExistingRowsBeforeErrorTurn(...args),
  sendEvent: jest.fn(),
  /** Real, because whether a skipped-persistence turn may raise an indicator is under test. */
  isAnnounceableReply: jest.requireActual('@librechat/api').isAnnounceableReply,
  announceReply: jest.requireActual('@librechat/api').announceReply,
  announceErrorTurn: jest.requireActual('@librechat/api').announceErrorTurn,
  persistedReasoningOverrideFields:
    jest.requireActual('@librechat/api').persistedReasoningOverrideFields,
  logAgentMemorySnapshot: jest.fn(),
  isScheduleFireRequest: (...args) => mockIsScheduleFireRequest(...args),
  subscriptionGenerationFence: jest.fn(() => undefined),
  createTriggerExecutionContext: (...args) =>
    jest.requireActual('@librechat/api').createTriggerExecutionContext(...args),
  toMessageTrigger: (...args) => jest.requireActual('@librechat/api').toMessageTrigger(...args),
  stampMessageTrigger: (...args) =>
    jest.requireActual('@librechat/api').stampMessageTrigger(...args),
  exemptFromConcurrencyLimiter: (...args) => mockExemptFromConcurrencyLimiter(...args),
  toPendingSteer: jest.fn((item) => item),
  promoteDrainedSteers: (...args) =>
    jest.requireActual('@librechat/api').promoteDrainedSteers(...args),
  isShutdownInProgress: () => false,
  /** Recorded onto the job so the steer route can honour the OWNING replica's
   *  seal capability rather than its own probe. */
  isSteerPreemptSupported: jest.fn(() => true),
  isSteerTerminalContinuationSupported: jest.fn(() => false),
  buildRecoveredSteerPayload: jest.fn((text, files) => {
    if (typeof text !== 'string' || (files != null && !Array.isArray(files))) {
      return null;
    }
    const fileIds = [...new Set((files ?? []).map((file) => file?.file_id))];
    if (fileIds.some((id) => typeof id !== 'string' || id.length === 0)) {
      return null;
    }
    return { text, fileIds: fileIds.sort() };
  }),
  getViolationInfo: (...args) => mockGetViolationInfo(...args),
  buildMessageFiles: jest.fn(() => []),
  resolveTitleTiming: jest.fn(() => 'immediate'),
  createConvoPersistenceSignal: jest.requireActual('@librechat/api').createConvoPersistenceSignal,
  recoverTurnMessageReference: jest.requireActual('@librechat/api').recoverTurnMessageReference,
  resolveConversationAnchor: jest.requireActual('@librechat/api').resolveConversationAnchor,
  getPromptAnchorMetadata: jest.requireActual('@librechat/api').getPromptAnchorMetadata,
  attachConversationCreatedAt: jest.requireActual('@librechat/api').attachConversationCreatedAt,
  resolveRunCodeWorkspaces: jest.requireActual('@librechat/api').resolveRunCodeWorkspaces,
  AttachmentStorageError: jest.requireActual('@librechat/api').AttachmentStorageError,
  encodeAndFormatImages: jest.requireActual('@librechat/api').encodeAndFormatImages,
  getCodeWorkspaceSelectionErrorDetails:
    jest.requireActual('@librechat/api').getCodeWorkspaceSelectionErrorDetails,
  canPersistEventFireError: jest.requireActual('@librechat/api').canPersistEventFireError,
  ensureEventTurnConversation: jest.requireActual('@librechat/api').ensureEventTurnConversation,
  getInitializedAgentJobMetadata:
    jest.requireActual('@librechat/api').getInitializedAgentJobMetadata,
  getStartedCodeApprovalMode: jest.requireActual('@librechat/api').getStartedCodeApprovalMode,
  persistEventTurnSnapshot: jest.requireActual('@librechat/api').persistEventTurnSnapshot,
  shouldPersistEventInitializationError:
    jest.requireActual('@librechat/api').shouldPersistEventInitializationError,
  getConversationWriteContext: jest.requireActual('@librechat/api').getConversationWriteContext,
  isExistingEventProjectTurn: jest.requireActual('@librechat/api').isExistingEventProjectTurn,
  resolvePersistableCodeEnvironmentDecision: (...args) =>
    jest.requireActual('@librechat/api').resolvePersistableCodeEnvironmentDecision(...args),
  getSafeErrorMetadata: jest.requireActual('@librechat/api').getSafeErrorMetadata,
  logGenerationStartFailure: jest.requireActual('@librechat/api').logGenerationStartFailure,
  resolveFailedTurnContent: jest.requireActual('@librechat/api').resolveFailedTurnContent,
  getFailedTurnTraceFields: (...args) => mockGetFailedTurnTraceFields(...args),
  isTemporaryTurn: jest.requireActual('@librechat/api').isTemporaryTurn,
  startAgentProjectContextResolution:
    jest.requireActual('@librechat/api').startAgentProjectContextResolution,
  prepareForegroundAppend: jest.fn(async ({ parent }) => ({ parent })),
  foregroundAppendRetry: jest.requireActual('@librechat/api').foregroundAppendRetry,
  isCompletionTurn: jest.requireActual('@librechat/api').isCompletionTurn,
  assertChatProjectInstructions: jest.requireActual('@librechat/api').assertChatProjectInstructions,
  getChatProjectTurnFailure: jest.requireActual('@librechat/api').getChatProjectTurnFailure,
  GenerationJobManager: mockGenerationJobManager,
  getReferencedQuotes: jest.fn((quotes) => {
    if (!Array.isArray(quotes)) {
      return null;
    }
    const normalized = quotes
      .filter((quote) => typeof quote === 'string' && quote.trim().length > 0)
      .map((quote) => quote.trim());
    return normalized.length > 0 ? normalized : null;
  }),
  cleanupMCPRequestContext: (...args) => mockCleanupMCPRequestContext(...args),
  createMCPRequestContext: (...args) => mockCreateMCPRequestContext(...args),
  getMCPRequestContext: (...args) => mockGetMCPRequestContext(...args),
  createChatFinalization: (...args) =>
    jest.requireActual('@librechat/api').createChatFinalization(...args),
  filterPersistableAbortContent: (...args) => mockFilterPersistableAbortContent(...args),
  cleanupMCPRequestContextForReq: (...args) => mockCleanupMCPRequestContextForReq(...args),
  decrementPendingRequest: (...args) => mockDecrementPendingRequest(...args),
  sanitizeMessageForTransmit: jest.fn((message) => message),
  checkAndIncrementPendingRequest: (...args) => mockCheckAndIncrementPendingRequest(...args),
  getAgentStartupTelemetry: (...args) => mockGetAgentStartupTelemetry(...args),
  acceptAgentStartupTelemetry: (...args) => mockAcceptAgentStartupTelemetry(...args),
  isUnpersistedPreliminaryParent: async ({
    userId,
    conversationId,
    parentMessageId,
    getMessages,
  }) => {
    if (typeof parentMessageId !== 'string' || !parentMessageId.endsWith('_')) {
      return false;
    }

    const filter = { user: userId, messageId: parentMessageId };
    if (conversationId && conversationId !== 'new') {
      filter.conversationId = conversationId;
    }

    const messages = await getMessages(filter, '_id');
    return messages.length === 0;
  },
  deleteAgentCheckpoint: (...args) => mockDeleteAgentCheckpoint(...args),
  createAgentEventActorTurn: (...args) => mockCreateAgentEventActorTurn(...args),
  createAgentEventActorDetachedActionLifecycle: (...args) =>
    mockCreateAgentEventActorDetachedActionLifecycle(...args),
  parseAgentEventActorDetachedCompletion: (value) => (value?.version === 1 ? value : undefined),
  EVENT_ACTOR_DETACHED_COMPLETION_SOURCE: 'librechat-event-actor',
  EVENT_ACTOR_DETACHED_COMPLETION_TYPE: 'librechat.event_actor.detached_completion',
  findAgentEventAppliedAction: (...args) => mockFindAgentEventAppliedAction(...args),
  createAgentEventActionRecorder: (...args) => mockCreateAgentEventActionRecorder(...args),
  resolveAgentTurnExecutionPlan: (...args) => mockResolveAgentTurnExecutionPlan(...args),
  canEventActorPause: (req, agents) =>
    req?.config?.endpoints?.agents?.toolApproval?.enabled === true ||
    agents.some(
      (agent) =>
        agent?.toolDefinitions?.some((tool) => tool?.name === 'ask_user_question') === true,
    ),
  isAgentEventRetentionActive: (expiredAt) =>
    expiredAt == null || new Date(expiredAt).getTime() > Date.now(),
  createMCPRuntimeRequestBody: ({
    messageId,
    conversationId,
    parentMessageId,
    codeEnvironmentMode,
    codeWorkspaces,
  }) => ({
    messageId,
    conversationId,
    parentMessageId,
    ...(codeEnvironmentMode !== undefined ? { codeEnvironmentMode } : {}),
    ...(codeWorkspaces !== undefined ? { codeWorkspaces } : {}),
  }),
}));

jest.mock('~/server/cleanup', () => ({
  disposeClient: jest.fn(),
}));

jest.mock('~/server/middleware', () => ({
  handleAbortError: jest.fn(() => Promise.resolve()),
}));

jest.mock('~/cache', () => ({
  logViolation: jest.fn(),
}));

jest.mock('~/models', () => ({
  getPersistedPrivateTextId: (...args) => mockGetPersistedPrivateTextId(...args),
  saveMessage: (...args) => mockSaveMessage(...args),
  saveConvo: (...args) => mockSaveConvo(...args),
  appendConvoMessageReference: (...args) => mockAppendConvoMessageReference(...args),
  getMessages: (...args) => mockGetMessages(...args),
  getConvo: (...args) => mockGetConvo(...args),
  getChatProjectGrant: async (viewer, id) => {
    const project = await mockGetChatProject(viewer.id, id);
    return project && { project, owner: true, permissions: 15 };
  },
  getProjectFiles: (...args) => mockGetFiles(...args),
  getAgentEventActorSnapshot: (...args) => mockGetAgentEventActorSnapshot(...args),
  commitAgentEventActorState: (...args) => mockCommitAgentEventActorState(...args),
  beginAgentEventActorLegacyTurn: (...args) => mockBeginAgentEventActorLegacyTurn(...args),
  completeAgentEventActorLegacyTurn: (...args) => mockCompleteAgentEventActorLegacyTurn(...args),
  recordAgentEventActorReconciliation: (...args) =>
    mockRecordAgentEventActorReconciliation(...args),
  resolveAgentEventActorReconciliation: (...args) =>
    mockResolveAgentEventActorReconciliation(...args),
  clearAgentEventActorReconciliation: (...args) => mockClearAgentEventActorReconciliation(...args),
  admitAgentEventActorAction: (...args) => mockAdmitAgentEventActorAction(...args),
  releaseAgentEventActorAction: (...args) => mockReleaseAgentEventActorAction(...args),
  hasAgentEventActorActionAdmission: (...args) => mockHasAgentEventActorActionAdmission(...args),
  getAgentEventActorReceipt: (...args) => mockGetAgentEventActorReceipt(...args),
  getAgentEventActorDetachedAction: (...args) => mockGetAgentEventActorDetachedAction(...args),
  claimAgentEventActorSuspension: (...args) => mockClaimAgentEventActorSuspension(...args),
  settleAgentEventActorSuspension: (...args) => mockSettleAgentEventActorSuspension(...args),
  stampConvoLastResponse: (...args) => mockStampConvoLastResponse(...args),
  isAgentTriggerPrincipalActive: (...args) => mockIsAgentTriggerPrincipalActive(...args),
  isSubagentOwnerAdmissible: (...args) => mockIsSubagentOwnerAdmissible(...args),
}));

jest.mock('~/server/services/Endpoints/agents/eventChildLease', () => ({
  acquireEventChildGenerationLease: (...args) => mockAcquireEventChildGenerationLease(...args),
}));

jest.mock('~/server/services/Endpoints/agents/titles', () => require('~/test/helpers/titleTasks'));

// Settles a triggered run that is not a schedule's; these requests are neither.
jest.mock('~/server/services/Events/settle', () => jest.fn(async () => true));
jest.mock('~/server/services/Schedules', () => ({
  recordScheduleOutcome: (...args) => mockRecordScheduleOutcome(...args),
  isScheduleLive: (...args) => mockIsScheduleLive(...args),
}));

jest.mock('~/server/services/Agents/triggers', () => ({
  settleAgentQueuedTurnExecutionAdmission: (...args) =>
    mockSettleAgentQueuedTurnExecutionAdmission(...args),
  verifyAgentQueuedTurnExecutionAdmission: (...args) =>
    mockVerifyAgentQueuedTurnExecutionAdmission(...args),
}));

const mockNotifyGoalTurnStart = jest.fn();
const mockNotifyGoalTurnEnd = jest.fn();
jest.mock('~/server/services/Agents/goals', () => ({
  ...jest.requireActual('~/server/services/Agents/goals'),
  notifyGoalTurnStart: (...args) => mockNotifyGoalTurnStart(...args),
  notifyGoalTurnEnd: (...args) => mockNotifyGoalTurnEnd(...args),
}));

const AgentController = require('../request');

function createResumableResponse() {
  const res = new EventEmitter();
  res.headersSent = false;
  res.writableEnded = false;
  res.finished = false;
  res.destroyed = false;
  res.json = jest.fn(() => {
    res.headersSent = true;
    res.writableEnded = true;
    res.finished = true;
    res.emit('finish');
    return res;
  });
  res.status = jest.fn(() => res);
  res.set = jest.fn(() => res);
  return res;
}

describe('ResumableAgentController, /goal turn calls (fork snotra)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMCPContexts = new WeakMap();
    mockCheckAndIncrementPendingRequest.mockResolvedValue({ allowed: true });
    mockDecrementPendingRequest.mockResolvedValue(undefined);
    mockGetConvo.mockImplementation(async (user, conversationId) => ({
      user,
      conversationId,
      createdAt: '2026-06-07T00:00:00.000Z',
    }));
    mockGetChatProject.mockReset().mockResolvedValue(null);
    mockGetFiles.mockReset().mockResolvedValue([]);
    mockGetMessages.mockResolvedValue([]);
    mockIsAgentTriggerPrincipalActive.mockResolvedValue(true);
    mockIsSubagentOwnerAdmissible.mockResolvedValue(true);
    mockAcquireEventChildGenerationLease.mockResolvedValue(jest.fn());
    mockIsScheduleFireRequest.mockImplementation((req) =>
      jest.requireActual('@librechat/api').isScheduleFireRequest(req),
    );
    mockExemptFromConcurrencyLimiter.mockImplementation((req) =>
      jest.requireActual('@librechat/api').isConcurrencyExempt(req),
    );
    mockRecordScheduleOutcome.mockResolvedValue(true);
    mockIsScheduleLive.mockResolvedValue(true);
    mockGenerationJobManager.createJob.mockResolvedValue({
      createdAt: 1000,
      metadata: {
        checkpointNamespace: '1000',
        providerExecutionId: 'provider-segment-1',
        providerDrained: true,
      },
      readyPromise: Promise.resolve(),
      abortController: new AbortController(),
      emitter: { on: jest.fn() },
    });
    mockGenerationJobManager.getResumeState.mockResolvedValue(null);
    mockGenerationJobManager.getJobStore.mockReturnValue({
      getJob: jest.fn().mockResolvedValue(null),
    });
    mockGenerationJobManager.getJob.mockResolvedValue(undefined);
    mockGenerationJobManager.updateMetadata.mockResolvedValue(undefined);
    mockGenerationJobManager.isRedis = false;
    mockGenerationJobManager.detachedAgentEventActionStoreMode = 'process_local';
    mockGenerationJobManager.supportsDetachedAgentEventActions = true;
    mockGenerationJobManager.persistAgentEventDetachedTerminalEvidence.mockResolvedValue(true);
    mockGenerationJobManager.emitChunk.mockResolvedValue(undefined);
    mockGenerationJobManager.emitDone.mockResolvedValue(undefined);
    mockGenerationJobManager.emitError.mockResolvedValue(undefined);
    mockGenerationJobManager.claimTerminalJob.mockResolvedValue({
      streamId: 'conversation-123',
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
    mockGenerationJobManager.completeJob.mockImplementation(
      async (_streamId, _error, _createdAt, options) => {
        await options?.beforeErrorPublication?.();
        return true;
      },
    );
    mockGenerationJobManager.beginProviderExecution.mockResolvedValue(true);
    mockGenerationJobManager.markProviderExecutionDrained.mockResolvedValue(true);
    mockGenerationJobManager.failPausePersistence.mockResolvedValue(true);
    mockGenerationJobManager.claimGeneration.mockResolvedValue(wonGenerationClaim());
    mockGenerationJobManager.resumeClaimedGeneration.mockResolvedValue(null);
    mockGenerationJobManager.takeoverGeneration.mockResolvedValue({ claimed: false });
    mockGenerationJobManager.releaseGeneration.mockResolvedValue(undefined);
    mockGenerationJobManager.hasJob.mockResolvedValue(true);
    mockGenerationJobManager.approvals.ownsPausePersistence.mockResolvedValue(true);
    mockGenerationJobManager.approvals.finishPausePersistence.mockResolvedValue(true);
    mockGenerationJobManager.steering.closeAndDrain.mockResolvedValue([]);
    mockGenerationJobManager.steering.park.mockResolvedValue(undefined);
    mockGenerationJobManager.steering.consumeRecovered.mockResolvedValue(true);
    mockSaveMessage.mockResolvedValue({});
    mockSaveConvo.mockResolvedValue({});
    mockAppendConvoMessageReference.mockResolvedValue({});
    mockDeleteAgentCheckpoint.mockResolvedValue(undefined);
    mockSettleAgentQueuedTurnExecutionAdmission.mockResolvedValue(true);
    mockVerifyAgentQueuedTurnExecutionAdmission.mockResolvedValue(true);
    mockGetAgentEventActorSnapshot.mockResolvedValue({ state: null, reconciliations: [] });
    mockCommitAgentEventActorState.mockResolvedValue({ status: 'stale' });
    mockBeginAgentEventActorLegacyTurn.mockResolvedValue(true);
    mockCompleteAgentEventActorLegacyTurn.mockResolvedValue(true);
    mockRecordAgentEventActorReconciliation.mockResolvedValue(true);
    mockResolveAgentEventActorReconciliation.mockResolvedValue(true);
    mockClearAgentEventActorReconciliation.mockResolvedValue(true);
    mockAdmitAgentEventActorAction.mockResolvedValue(true);
    mockReleaseAgentEventActorAction.mockResolvedValue(true);
    mockHasAgentEventActorActionAdmission.mockResolvedValue(false);
    mockGetAgentEventActorReceipt.mockResolvedValue(null);
    mockGetAgentEventActorDetachedAction.mockResolvedValue(null);
    mockClaimAgentEventActorSuspension.mockResolvedValue({ status: 'claimed' });
    mockSettleAgentEventActorSuspension.mockResolvedValue({ status: 'settled' });
  });

  const { Constants } = require('librechat-data-provider');

  /** Runs one agent turn to its goal turn end; `sendMessage` decides how it ends. */
  const runTurn = async (sendMessage, { run } = {}) => {
    /** The saved row is what the turn end reports from. */
    mockSaveMessage.mockImplementation(async (_req, message) => message);
    const ended = new Promise((resolve) => {
      mockNotifyGoalTurnEnd.mockImplementation(resolve);
    });
    const client = {
      options: {},
      savedMessageIds: new Set(),
      skipSaveUserMessage: false,
      ...(run && { run }),
      sendMessage: jest.fn(sendMessage),
    };
    const req = {
      user: { id: 'user-123', tenantId: 'tenant-1' },
      body: {
        text: '/goal all tests pass',
        messageId: 'user-msg',
        parentMessageId: Constants.NO_PARENT,
        conversationId: 'new',
        agent_id: 'agent-1',
        endpointOption: { endpoint: 'agents', modelOptions: { model: 'gpt-4.1' } },
      },
      config: {},
    };
    await AgentController(
      req,
      createResumableResponse(),
      jest.fn(),
      jest.fn().mockResolvedValue({ client }),
      jest.fn(),
    );
    await ended;
    return req;
  };

  const startTurn = (options) => {
    const userMessage = {
      messageId: 'user-msg',
      parentMessageId: Constants.NO_PARENT,
      conversationId: options.conversationId,
      text: '/goal all tests pass',
    };
    options.onStart(userMessage, 'response-msg');
  };

  const answer = async (_text, options) => {
    startTurn(options);
    return {
      messageId: 'response-msg',
      parentMessageId: 'user-msg',
      conversationId: options.conversationId,
      content: [{ type: 'text', text: 'All green.' }],
      databasePromise: Promise.resolve({
        conversation: { conversationId: options.conversationId, title: 'Tests' },
      }),
    };
  };

  it('tells the goal service when the turn starts, with what the person typed', async () => {
    const req = await runTurn(answer);

    expect(mockNotifyGoalTurnStart).toHaveBeenCalledTimes(1);
    expect(mockNotifyGoalTurnStart).toHaveBeenCalledWith({
      appConfig: req.config,
      userId: 'user-123',
      conversationId: expect.any(String),
      agentId: 'agent-1',
      userText: '/goal all tests pass',
    });
  });

  it('reports a finished turn as completed, with its reply', async () => {
    const req = await runTurn(answer);

    expect(mockNotifyGoalTurnEnd).toHaveBeenCalledTimes(1);
    expect(mockNotifyGoalTurnEnd).toHaveBeenCalledWith({
      appConfig: req.config,
      userId: 'user-123',
      tenantId: 'tenant-1',
      conversationId: expect.any(String),
      agentId: 'agent-1',
      userText: '/goal all tests pass',
      responseMessageId: 'response-msg',
      responseContent: [{ type: 'text', text: 'All green.' }],
      outcome: 'completed',
    });
  });

  it('reports a turn cut on an empty preempt boundary as aborted', async () => {
    await runTurn(answer, {
      run: {
        getPreemptStats: () => ({ emptyBoundaries: 1 }),
        getHaltReason: () => 'preempt_incomplete',
      },
    });

    expect(mockNotifyGoalTurnEnd).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'aborted' }),
    );
  });

  it('reports a failed turn as an error', async () => {
    await runTurn(async (_text, options) => {
      startTurn(options);
      throw new Error('provider down');
    });

    expect(mockNotifyGoalTurnEnd).toHaveBeenCalledTimes(1);
    expect(mockNotifyGoalTurnEnd).toHaveBeenCalledWith(
      expect.objectContaining({ responseMessageId: 'response-msg', outcome: 'error' }),
    );
  });

  it('reports a turn the person stopped as aborted, not as an error', async () => {
    const job = await mockGenerationJobManager.createJob();
    mockGenerationJobManager.createJob.mockResolvedValue(job);

    await runTurn(async (_text, options) => {
      startTurn(options);
      job.abortController.abort();
      throw new Error('aborted');
    });

    expect(mockNotifyGoalTurnEnd).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'aborted' }),
    );
  });

  it('runs the generation with the conversation id it made in its trace baggage', async () => {
    const { context, propagation } = require('@opentelemetry/api');
    const { AsyncLocalStorageContextManager } = require('@opentelemetry/context-async-hooks');
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    let carried;
    mockNotifyGoalTurnStart.mockImplementationOnce(() => {
      carried = propagation.getBaggage(context.active())?.getEntry('conversationId')?.value;
    });
    try {
      await runTurn(answer);
    } finally {
      context.disable();
    }

    const [{ conversationId }] = mockNotifyGoalTurnStart.mock.calls[0];
    expect(conversationId).not.toBe('new');
    expect(carried).toBe(conversationId);
  });
});
