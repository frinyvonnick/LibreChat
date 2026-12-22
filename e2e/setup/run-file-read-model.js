/**
 * Fork (snotra) read-run-file: provider-boundary script of the `read_run_file` scenario.
 *
 * The child writes a spending file in the fake sandbox, lists it and publishes it. The parent
 * then reads it with `read_run_file`, once by its id, once by an unknown id and, when the
 * scenario names one, by the id of a file from another conversation. The parent's last reply
 * carries the three tool answers as JSON, for the spec to check.
 */
const MARKER = 'E2E_RUN_FILE_READ:';
const CHILD_MARKER = 'E2E_RUN_FILE_READ_CHILD:';
const RESULT_PREFIX = 'E2E read result ';

function createRunFileReadResponses({ findLastToolMessage, getContentText, messageType }) {
  const parse = (message) => {
    try {
      return JSON.parse(getContentText(message?.content));
    } catch {
      return null;
    }
  };

  function readScenario(text) {
    const match = text.match(/E2E_RUN_FILE_READ(_CHILD)?:(\{[^\n]*\})/);
    if (!match) return null;
    try {
      const value = JSON.parse(match[2]);
      if (!/^[A-Za-z0-9-]+$/.test(value.label) || typeof value.childId !== 'string') return null;
      if (!['formula', 'literal', 'csv'].includes(value.kind)) return null;
      return { ...value, child: Boolean(match[1]) };
    } catch {
      return null;
    }
  }

  function resolveScenario(scenario, messages) {
    const { label, kind, childId, foreignId } = scenario;
    const callId = (step) => `call_e2e_read_${label}_${step}`;
    const resultFor = (step) => findLastToolMessage(messages, callId(step));
    const call = (step, name, args = {}) => ({
      response: '',
      toolCalls: [{ id: callId(step), name, args, type: 'tool_call' }],
    });
    const filename = `depenses-${label}.${kind === 'csv' ? 'csv' : 'xlsx'}`;

    if (scenario.child) {
      if (!resultFor('write')) {
        return call('write', 'bash_tool', {
          command: `python3 make_spending.py\n# E2E_RUN_FILE_WORKBOOK:${label}:${kind}`,
        });
      }
      const catalog = resultFor('catalog');
      if (!catalog) return call('catalog', 'list_run_files');
      const artifact = parse(catalog)?.artifacts?.find((entry) => entry.filename === filename);
      if (!artifact?.artifact_id) {
        return { response: `E2E read failed ${label}: output was not captured` };
      }
      const publication = resultFor('publish');
      if (!publication) {
        return call('publish', 'publish_artifact', { artifact_id: artifact.artifact_id });
      }
      const published = parse(publication);
      if (!published?.file_id) {
        return { response: `E2E read failed ${label}: publication did not persist` };
      }
      return { response: `E2E read child ${JSON.stringify({ publishedId: published.file_id })}` };
    }

    const child = resultFor('delegate');
    if (!child) {
      return call('delegate', 'subagent', {
        description: `${CHILD_MARKER}${JSON.stringify(scenario)}`,
        subagent_type: childId,
      });
    }
    const proof = getContentText(child.content).match(/E2E read child (\{[^\n]*\})/);
    if (!proof) return { response: `E2E read failed ${label}: the child published nothing` };
    const { publishedId } = JSON.parse(proof[1]);
    const readArgs =
      kind === 'csv'
        ? { file_id: publishedId, start_line: 13 }
        : { file_id: publishedId, range: 'B14' };
    const read = resultFor('read');
    if (!read) return call('read', 'read_run_file', readArgs);
    const unknown = resultFor('unknown');
    if (!unknown) return call('unknown', 'read_run_file', { file_id: `unknown-${label}` });
    let foreign = null;
    if (foreignId) {
      foreign = resultFor('foreign');
      if (!foreign) return call('foreign', 'read_run_file', { file_id: foreignId });
    }
    return {
      response: `${RESULT_PREFIX}${label} ${JSON.stringify({
        publishedId,
        read: getContentText(read.content),
        unknown: getContentText(unknown.content),
        foreign: foreign ? getContentText(foreign.content) : null,
      })}`,
    };
  }

  function resolveInvocation(messages) {
    for (let index = (messages ?? []).length - 1; index >= 0; index--) {
      if (!['human', 'user'].includes(messageType(messages[index]))) continue;
      const scenario = readScenario(getContentText(messages[index].content));
      if (scenario) return resolveScenario(scenario, messages);
    }
    return null;
  }

  return {
    responsesForText: (text) =>
      text.includes(MARKER)
        ? { responses: [''], sleep: 15, overrideSubagentModel: true, resolveInvocation }
        : null,
    resolveInvocation,
    isFixtureAgents: (agents) =>
      (agents ?? []).some((agent) => agent.name?.startsWith('E2E Read Run File')),
  };
}

module.exports = { createRunFileReadResponses };
