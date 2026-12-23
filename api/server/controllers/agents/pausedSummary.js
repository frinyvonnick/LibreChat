/**
 * Fork (snotra): the conversation summary a run paused on an approval card ran with. The SDK
 * keeps the summary out of the checkpoint and puts it in front of the history at each model
 * call, so the pause stores it on its pending action and the resume hands it back to the rebuilt
 * run. Read back from the job store, it is checked before use: anything else than a text and a
 * token count resumes without a summary.
 *
 * @param {unknown} summary
 * @returns {{ text: string, tokenCount: number } | undefined}
 */
function readPausedSummary(summary) {
  if (summary == null || typeof summary !== 'object') {
    return undefined;
  }
  const { text, tokenCount } = summary;
  if (typeof text !== 'string' || !Number.isFinite(tokenCount) || tokenCount < 0) {
    return undefined;
  }
  return { text, tokenCount };
}

module.exports = { readPausedSummary };
