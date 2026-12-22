const { logger } = require('@librechat/data-schemas');
const { parseGoalCommand } = require('librechat-data-provider');
const { getGoalService } = require('~/server/services/Agents/goals');
const { hasGoalConfig } = require('~/server/services/Agents/goalConfig');

/** What the person may see of a goal: no owner, no internal counters. */
const presentGoal = (goal) =>
  goal == null
    ? null
    : {
        conversationId: goal.conversationId,
        condition: goal.condition,
        status: goal.status,
        startedAt: goal.startedAt,
        relaunches: goal.relaunches,
        maxRelaunches: goal.budget?.maxRelaunches,
        pendingRelaunch: goal.pendingRelaunch ?? null,
        lastVerdict: goal.lastVerdict ?? null,
      };

const hasConversation = (conversationId) =>
  typeof conversationId === 'string' && conversationId !== '' && conversationId !== 'new';

/**
 * `/goal` and `/goal clear` read or stop the conversation's goal without
 * starting a turn. `/goal <condition>` goes on as the turn's message: its end
 * sets the goal (services/Agents/goals).
 */
const interceptGoalCommand = async (req, res, next) => {
  if (!hasGoalConfig(req.config)) {
    return next();
  }
  const command = parseGoalCommand(req.body?.text);
  if (command == null || command.kind === 'set') {
    return next();
  }
  const conversationId = req.body?.conversationId;
  try {
    let goal = null;
    if (hasConversation(conversationId)) {
      goal =
        command.kind === 'clear'
          ? await getGoalService().clearGoal(req.user.id, conversationId)
          : await getGoalService().getGoal(req.user.id, conversationId);
    }
    return res.status(200).json({ goalCommand: command.kind, goal: presentGoal(goal) });
  } catch (error) {
    logger.error('[goal] The goal command failed', error);
    return res.status(500).json({ code: 'GOAL_COMMAND_FAILED' });
  }
};

const GoalStatusController = async (req, res) => {
  try {
    const goal = await getGoalService().getGoal(req.user.id, req.params.conversationId);
    return res.status(200).json({ goal: presentGoal(goal) });
  } catch (error) {
    logger.error('[goal] The goal could not be read', error);
    return res.status(500).json({ code: 'GOAL_READ_FAILED' });
  }
};

const GoalClearController = async (req, res) => {
  try {
    const goal = await getGoalService().clearGoal(req.user.id, req.params.conversationId);
    return res.status(200).json({ goal: presentGoal(goal) });
  } catch (error) {
    logger.error('[goal] The goal could not be cleared', error);
    return res.status(500).json({ code: 'GOAL_CLEAR_FAILED' });
  }
};

module.exports = { interceptGoalCommand, GoalStatusController, GoalClearController, presentGoal };
