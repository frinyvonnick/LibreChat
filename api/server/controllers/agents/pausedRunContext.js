/**
 * Fork (snotra): the run context a turn paused on an approval card ran with, by agent: the text
 * of the turn's attached files and the memory block, which close the system message when the
 * turn does not move them out of it. A resume that rebuilt it would drop it, or, with memories
 * changed since, send another system message, and a prefix cache would read the whole prompt
 * again. So the pause stores the exact text on its pending action, server side only, and the
 * resume puts it back as it was, without reading the memories again. Read back from the job
 * store, it is checked before use: anything else than texts by agent id resumes without it.
 *
 * @param {unknown} runContexts
 * @returns {Record<string, string> | undefined}
 */
function readPausedRunContexts(runContexts) {
  if (runContexts == null || typeof runContexts !== 'object' || Array.isArray(runContexts)) {
    return undefined;
  }
  const entries = Object.entries(runContexts);
  if (entries.some(([, text]) => typeof text !== 'string')) {
    return undefined;
  }
  return Object.fromEntries(entries);
}

/**
 * The turn's run contexts with an agent's added, unless the turn moved it out of the system
 * message (`holdRunContext`): then the paused turn's context is on the job instead.
 *
 * @param {Record<string, string> | undefined} runContexts
 * @param {string} agentId
 * @param {string} runContext
 * @param {boolean} held
 * @returns {Record<string, string> | undefined}
 */
function withRunContext(runContexts, agentId, runContext, held) {
  return held || !runContext ? runContexts : { ...runContexts, [agentId]: runContext };
}

/**
 * The run context of a resumed agent: the paused one, then its scoped files, in the order the
 * first pass joined them (`holdRunContext`).
 *
 * @param {Record<string, string> | undefined} runContexts
 * @param {string} agentId
 * @param {string | undefined} scopedContext
 * @returns {string}
 */
function resumedRunContext(runContexts, agentId, scopedContext) {
  const paused =
    runContexts != null && Object.hasOwn(runContexts, agentId) ? runContexts[agentId] : undefined;
  return [paused, scopedContext].filter(Boolean).join('\n\n');
}

module.exports = { readPausedRunContexts, resumedRunContext, withRunContext };
