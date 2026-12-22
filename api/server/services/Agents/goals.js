const { logger } = require('@librechat/data-schemas');
const { createConversationGoalService, GenerationJobManager } = require('@librechat/api');
const methods = require('~/models');

let goalService;
/** Set by ./triggers when it loads; a require from here would close a cycle. */
let enqueueRelaunch;

const setGoalRelaunchQueue = (enqueue) => {
  enqueueRelaunch = enqueue;
};

/** `/goal` for agent conversations: judged at each turn end, relaunched through
 * the durable trigger queue (`goal-continue` source of ./triggers). Built on
 * first use, so loading a controller does not build it. */
const getGoalService = () => {
  goalService ??= createConversationGoalService({
    methods,
    enqueue: async (...args) => {
      if (enqueueRelaunch == null) {
        throw new Error('The agent trigger service is not loaded');
      }
      return enqueueRelaunch(...args);
    },
    getGenerationJob: (conversationId) => GenerationJobManager.getJob(conversationId),
  });
  return goalService;
};

/**
 * Called once a turn's reply is saved. Never awaited by the turn and never
 * throws: the evaluator call must not delay or fail the reply.
 * @param {import('@librechat/api').GoalTurnEnd} turn
 */
const notifyGoalTurnEnd = (turn) => {
  if (turn?.appConfig?.endpoints?.agents?.goal == null) {
    return;
  }
  getGoalService()
    .handleTurnEnd(turn)
    .catch((error) => {
      logger.error('[goal] Turn end handling failed', error);
    });
};

/**
 * Called when a turn starts: `/goal <condition>` is recorded at once, so the
 * chip shows it during that turn. Never awaited and never throws.
 * @param {import('@librechat/api').GoalTurnStart} turn
 */
const notifyGoalTurnStart = (turn) => {
  if (turn?.appConfig?.endpoints?.agents?.goal == null) {
    return;
  }
  getGoalService()
    .handleTurnStart(turn)
    .catch((error) => {
      logger.error('[goal] Turn start handling failed', error);
    });
};

/** @returns {'aborted' | 'step_limit' | 'completed'} */
const goalTurnOutcome = ({ aborted, stepLimitReached }) => {
  if (aborted) {
    return 'aborted';
  }
  return stepLimitReached ? 'step_limit' : 'completed';
};

module.exports = {
  getGoalService,
  setGoalRelaunchQueue,
  notifyGoalTurnStart,
  notifyGoalTurnEnd,
  goalTurnOutcome,
};
