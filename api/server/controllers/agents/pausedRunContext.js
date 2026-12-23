/**
 * Fork (snotra): the run context a turn paused on an approval card ran with, by agent: the text
 * of the turn's attached files and the memory block, which close the system message when the
 * turn does not move them out of it. A resume that rebuilt it would drop it, or, with memories
 * changed since, send another system message, and a prefix cache would read the whole prompt
 * again. So the pause stores the exact text on its pending action, server side only, and the
 * resume puts it back as it was, without reading the memories again. The two parts stay apart
 * so the resume inspects each under the filters the first pass used for it (`files`,
 * `memories`), with whether the memory block holds the memories' keys (`withKeys`, for an agent
 * with memory tools). Read back from the job store, it is checked before use: anything else
 * than those by agent id resumes without it.
 *
 * @typedef {{ files: string, memories: string, memoriesHoldKeys: boolean }} PausedRunContext
 */

/**
 * @param {unknown} runContexts
 * @returns {Record<string, PausedRunContext> | undefined}
 */
function readPausedRunContexts(runContexts) {
  if (runContexts == null || typeof runContexts !== 'object' || Array.isArray(runContexts)) {
    return undefined;
  }
  const entries = Object.entries(runContexts);
  const wellFormed = entries.every(
    ([, context]) =>
      context != null &&
      typeof context === 'object' &&
      typeof context.files === 'string' &&
      typeof context.memories === 'string' &&
      typeof context.memoriesHoldKeys === 'boolean',
  );
  if (!wellFormed) {
    return undefined;
  }
  return Object.fromEntries(
    entries.map(([agentId, context]) => [
      agentId,
      {
        files: context.files,
        memories: context.memories,
        memoriesHoldKeys: context.memoriesHoldKeys,
      },
    ]),
  );
}

/**
 * The turn's run contexts with an agent's added, unless the turn moved it out of the system
 * message (`holdRunContext`): then the paused turn's context is on the job instead.
 *
 * @param {Record<string, PausedRunContext> | undefined} runContexts
 * @param {string} agentId
 * @param {PausedRunContext} runContext
 * @param {boolean} held
 * @returns {Record<string, PausedRunContext> | undefined}
 */
function withRunContext(runContexts, agentId, runContext, held) {
  return held || (!runContext.files && !runContext.memories)
    ? runContexts
    : { ...runContexts, [agentId]: runContext };
}

/**
 * @param {Record<string, PausedRunContext> | undefined} runContexts
 * @param {string} agentId
 * @returns {PausedRunContext | undefined}
 */
function pausedRunContextOf(runContexts, agentId) {
  return runContexts != null && Object.hasOwn(runContexts, agentId)
    ? runContexts[agentId]
    : undefined;
}

/**
 * The run context of a resumed agent: the paused one, then its scoped files, in the order the
 * first pass joined them (`holdRunContext`).
 *
 * @param {Record<string, PausedRunContext> | undefined} runContexts
 * @param {string} agentId
 * @param {string | undefined} scopedContext
 * @returns {string}
 */
function resumedRunContext(runContexts, agentId, scopedContext) {
  const paused = pausedRunContextOf(runContexts, agentId);
  return [paused?.files, paused?.memories, scopedContext].filter(Boolean).join('\n\n');
}

/**
 * What a resumed agent sends the model from its stored run context, by filter source, for
 * `assertModelBoundContent`: the job store is outside the request, and the filters may have
 * changed since the pause. A memory block that holds the memories' keys and values together
 * (`withKeys`) is inspected under both fields, so a rule on either finds its text; one of
 * values alone (`withoutKeys`) only as values, as the first pass inspects it. The whole block
 * is inspected, its fixed instructions, dates and keys included: stricter than the first pass,
 * which reads each memory's fields, never looser.
 *
 * @param {Record<string, PausedRunContext> | undefined} runContexts
 * @param {string} agentId
 * @param {string | undefined} scopedContext
 * @returns {{ files: string[], memories: Array<{ key?: string, value: string }> }}
 */
function resumedModelBoundContent(runContexts, agentId, scopedContext) {
  const paused = pausedRunContextOf(runContexts, agentId);
  return {
    files: [scopedContext, paused?.files].filter(Boolean),
    memories: paused?.memories
      ? [
          paused.memoriesHoldKeys
            ? { key: paused.memories, value: paused.memories }
            : { value: paused.memories },
        ]
      : [],
  };
}

module.exports = {
  readPausedRunContexts,
  resumedModelBoundContent,
  resumedRunContext,
  withRunContext,
};
