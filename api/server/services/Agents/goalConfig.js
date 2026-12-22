const { frameGoalRow, isGoalTurn, readGoalConfig } = require('@librechat/api');

/**
 * Fork (snotra): whether librechat.yaml turns `/goal` on: a `snotra.goal` block without
 * `enabled: false`. Read from the config itself, so a deployment without the block, and a test
 * that stubs `@librechat/api`, touch nothing of `/goal`.
 * @param {import('@librechat/data-schemas').AppConfig | undefined} appConfig
 * @returns {boolean}
 */
const hasGoalConfig = (appConfig) => {
  const goal = appConfig?.config?.snotra?.goal;
  return goal != null && goal.enabled !== false;
};

const NO_GOAL = { frame: (row) => row, isGoalTurn: false };

/**
 * What a turn's history needs of `/goal`: `frame` gives the row the model reads for a
 * `/goal <condition>` message, `isGoalTurn` says the latest message sets or relaunches a goal.
 * @param {import('@librechat/data-schemas').AppConfig | undefined} appConfig
 * @param {object | undefined} latest - the latest message of the turn
 * @returns {{ frame: <Row>(row: Row) => Row, isGoalTurn: boolean }}
 */
function readGoalHistory(appConfig, latest) {
  if (!hasGoalConfig(appConfig)) {
    return NO_GOAL;
  }
  const goalConfig = readGoalConfig(appConfig);
  return {
    frame: (row) => frameGoalRow(row, goalConfig),
    isGoalTurn: isGoalTurn(latest, goalConfig),
  };
}

module.exports = { hasGoalConfig, readGoalHistory };
