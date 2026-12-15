/**
 * Fork (snotra): provider-boundary script of the self-copies scenario.
 *
 * A producer agent spawns two copies of itself (`self`). The production copy writes a spending
 * workbook, lists it and publishes it. The review copy, its sister, reads the published file by
 * id. A named sibling agent, another agent of the same parent, tries the same read. The
 * producer's last reply carries the three outcomes as JSON, for the spec to check.
 */
const MARKER = 'E2E_RUN_FILE_COPIES:';
const PRODUCE_MARKER = 'E2E_RUN_FILE_COPIES_PRODUCE:';
const REVIEW_MARKER = 'E2E_RUN_FILE_COPIES_REVIEW:';
const OTHER_MARKER = 'E2E_RUN_FILE_COPIES_OTHER:';
const RESULT_PREFIX = 'E2E copies result ';
const SELF_TYPE = 'self';

function createRunFileCopiesResponses({ findLastToolMessage, getContentText, messageType }) {
  const parse = (message) => {
    try {
      return JSON.parse(getContentText(message?.content));
    } catch {
      return null;
    }
  };

  function readScenario(text) {
    const match = text.match(/E2E_RUN_FILE_COPIES(_PRODUCE|_REVIEW|_OTHER)?:(\{[^\n]*\})/);
    if (!match) return null;
    try {
      const value = JSON.parse(match[2]);
      if (!/^[A-Za-z0-9-]+$/.test(value.label) || typeof value.otherId !== 'string') return null;
      return { ...value, role: match[1] ? match[1].slice(1).toLowerCase() : 'producer' };
    } catch {
      return null;
    }
  }

  function resolveScenario(scenario, messages) {
    const { label, otherId, role } = scenario;
    const callId = (step) => `call_e2e_copies_${label}_${role}_${step}`;
    const resultFor = (step) => findLastToolMessage(messages, callId(step));
    const call = (step, name, args = {}) => ({
      response: '',
      toolCalls: [{ id: callId(step), name, args, type: 'tool_call' }],
    });
    const filename = `depenses-${label}.xlsx`;

    if (role === 'produce') {
      if (!resultFor('write')) {
        return call('write', 'bash_tool', {
          command: `python3 make_spending.py\n# E2E_RUN_FILE_WORKBOOK:${label}:formula`,
        });
      }
      const catalog = resultFor('catalog');
      if (!catalog) return call('catalog', 'list_run_files');
      const artifact = parse(catalog)?.artifacts?.find((entry) => entry.filename === filename);
      if (!artifact?.artifact_id) {
        return {
          response: `E2E copies produce ${JSON.stringify({ error: getContentText(catalog.content) })}`,
        };
      }
      const publication = resultFor('publish');
      if (!publication) {
        return call('publish', 'publish_artifact', { artifact_id: artifact.artifact_id });
      }
      const published = parse(publication);
      return {
        response: `E2E copies produce ${JSON.stringify(
          published?.file_id
            ? { publishedId: published.file_id }
            : { error: getContentText(publication.content) },
        )}`,
      };
    }

    if (role === 'review' || role === 'other') {
      const read = resultFor('read');
      if (!read) return call('read', 'read_run_file', { file_id: scenario.fileId, range: 'B14' });
      return { response: `E2E copies ${role} ${getContentText(read.content)}` };
    }

    const childText = (step) => {
      const child = resultFor(step);
      return child ? getContentText(child.content) : null;
    };
    const delegate = (step, type, marker, fields = {}) =>
      call(step, 'subagent', {
        description: `${marker}${JSON.stringify({ label, otherId, ...fields })}`,
        subagent_type: type,
      });

    const produced = childText('produce');
    if (produced == null) return delegate('produce', SELF_TYPE, PRODUCE_MARKER);
    const proof = produced.match(/E2E copies produce (\{[^\n]*\})/);
    const production = proof ? JSON.parse(proof[1]) : { error: produced };
    if (!production.publishedId) {
      return { response: `${RESULT_PREFIX}${label} ${JSON.stringify({ production })}` };
    }
    const fileId = production.publishedId;
    const reviewed = childText('review');
    if (reviewed == null) return delegate('review', SELF_TYPE, REVIEW_MARKER, { fileId });
    const other = childText('other');
    if (other == null) return delegate('other', otherId, OTHER_MARKER, { fileId });
    const after = (text, role) =>
      text.match(new RegExp(`E2E copies ${role} ([^\\n]*)`))?.[1] ?? text;
    return {
      response: `${RESULT_PREFIX}${label} ${JSON.stringify({
        production,
        review: after(reviewed, 'review'),
        other: after(other, 'other'),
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
      (agents ?? []).some((agent) => agent.name?.startsWith('E2E Run File Copies')),
  };
}

module.exports = { createRunFileCopiesResponses };
