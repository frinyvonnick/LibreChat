import { extractEnvVariable } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';
import { getCustomEndpointConfig } from '~/app/config';
import { resolveHeaders } from '~/utils/env';

/** What the evaluator may answer. `paused` is never the model's: it stands for
 * an answer that could not be read or a model that could not be reached. */
export type GoalEvaluationVerdict = 'met' | 'not_yet' | 'impossible' | 'waiting_for_human';

export interface GoalEvaluation {
  verdict: GoalEvaluationVerdict | 'paused';
  reason: string;
}

export interface GoalCompletionRequest {
  system: string;
  user: string;
}

/** One stateless model call: no history, no tools. */
export type GoalCompletion = (request: GoalCompletionRequest) => Promise<string>;

const MODEL_VERDICTS: ReadonlySet<string> = new Set([
  'met',
  'not_yet',
  'impossible',
  'waiting_for_human',
]);

/** A tool's arguments or output beyond this are cut in the transcript, so one
 * large output cannot push the rest of the turn out of the evaluator's window. */
const TOOL_FIELD_MAX_CHARS = 1_500;
/** Longest reason kept from the evaluator, shown to the person and the agent. */
const REASON_MAX_CHARS = 500;

const SYSTEM_PROMPT = [
  'You judge whether an agent has reached a goal, from the end of its conversation only.',
  'Answer with one JSON object and nothing else:',
  '{"verdict": "met" | "not_yet" | "impossible" | "waiting_for_human", "reason": "<une phrase en français>"}',
  '- met: the transcript shows the condition holds (a passing check, an exit code, an explicit result).',
  '- not_yet: work remains and the agent can keep going on its own.',
  '- impossible: the condition cannot be reached, whatever the agent does.',
  '- waiting_for_human: the agent needs an answer, an approval or a resource only the person can give.',
  'Claims without evidence in the transcript do not make a goal met.',
  'Write the reason in French: the person and the agent read it.',
].join('\n');

function unreadable(reason: string): GoalEvaluation {
  return { verdict: 'paused', reason };
}

function stripReasoning(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, '');
}

function candidateObjects(text: string): string[] {
  const candidates: string[] = [];
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    const end = text.lastIndexOf('}');
    for (let close = end; close > start; close = text.lastIndexOf('}', close - 1)) {
      candidates.push(text.slice(start, close + 1));
    }
  }
  return candidates;
}

/** Reads the evaluator's answer. Anything but a known verdict with a reason pauses. */
export function parseGoalEvaluation(text: string): GoalEvaluation {
  for (const candidate of candidateObjects(stripReasoning(text))) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (parsed == null || typeof parsed !== 'object') {
      continue;
    }
    const { verdict, reason } = parsed as { verdict?: unknown; reason?: unknown };
    if (
      typeof verdict === 'string' &&
      MODEL_VERDICTS.has(verdict) &&
      typeof reason === 'string' &&
      reason.trim() !== ''
    ) {
      return {
        verdict: verdict as GoalEvaluationVerdict,
        reason: reason.trim().slice(0, REASON_MAX_CHARS),
      };
    }
    return unreadable('La réponse de l’évaluateur n’a pas de verdict connu avec sa raison.');
  }
  return unreadable('La réponse de l’évaluateur n’est pas un objet JSON.');
}

interface TranscriptMessage {
  isCreatedByUser?: boolean;
  text?: string | null;
  content?: unknown;
}

function cut(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '');
  return text.length > TOOL_FIELD_MAX_CHARS ? `${text.slice(0, TOOL_FIELD_MAX_CHARS)}…` : text;
}

function renderPart(part: unknown): string | undefined {
  if (part == null || typeof part !== 'object') {
    return;
  }
  const { type } = part as { type?: unknown };
  if (type === 'text') {
    const text = (part as { text?: unknown }).text;
    return typeof text === 'string' ? text : (text as { value?: string } | undefined)?.value;
  }
  if (type === 'tool_call') {
    const call = (part as { tool_call?: { name?: unknown; args?: unknown; output?: unknown } })
      .tool_call;
    const output = call?.output == null ? '' : ` → ${cut(call.output)}`;
    return `(tool ${String(call?.name ?? '')} ${cut(call?.args)}${output})`;
  }
  return;
}

function renderMessage(message: TranscriptMessage): string {
  const parts = Array.isArray(message.content)
    ? message.content.map(renderPart).filter((part): part is string => !!part)
    : [];
  const body = parts.length > 0 ? parts.join('\n') : (message.text ?? '');
  return `[${message.isCreatedByUser === true ? 'user' : 'assistant'}] ${body}`;
}

/** The end of the conversation, oldest first, within `maxChars`. Reasoning is left out. */
export function buildGoalTranscript(messages: TranscriptMessage[], maxChars: number): string {
  const transcript = messages.map(renderMessage).join('\n\n');
  return transcript.length > maxChars ? transcript.slice(transcript.length - maxChars) : transcript;
}

export async function evaluateGoal({
  condition,
  transcript,
  complete,
}: {
  condition: string;
  transcript: string;
  complete: GoalCompletion;
}): Promise<GoalEvaluation> {
  let answer: string;
  try {
    answer = await complete({
      system: SYSTEM_PROMPT,
      user: `Goal condition:\n${condition}\n\nEnd of the conversation:\n${transcript}`,
    });
  } catch (error) {
    return unreadable(
      `L’évaluateur est injoignable : ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return parseGoalEvaluation(answer);
}

export interface GoalEvaluatorSettings {
  endpoint: string;
  model: string;
  maxOutputTokens: number;
  timeoutMs: number;
  /** Request fields for this call alone, e.g. the one that turns the model's reasoning off. */
  addParams?: Record<string, unknown>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Calls a custom endpoint of `endpoints.custom` (an OpenAI-compatible server
 * whose key and address the server holds) for one chat completion. The
 * endpoint's headers and `addParams` go with the request, as for its chats;
 * the evaluator's own `addParams` go over them.
 */
export function createCustomEndpointGoalCompletion({
  appConfig,
  evaluator,
  fetch = globalThis.fetch,
}: {
  appConfig: AppConfig;
  evaluator: GoalEvaluatorSettings;
  fetch?: Fetch;
}): GoalCompletion {
  return async ({ system, user }) => {
    const endpoint = getCustomEndpointConfig({ endpoint: evaluator.endpoint, appConfig });
    if (endpoint == null) {
      throw new Error(`The goal evaluator endpoint "${evaluator.endpoint}" is not configured.`);
    }
    const apiKey = extractEnvVariable(endpoint.apiKey ?? '');
    const baseURL = extractEnvVariable(endpoint.baseURL ?? '').replace(/\/+$/, '');
    if (
      apiKey === '' ||
      baseURL === '' ||
      apiKey === 'user_provided' ||
      baseURL === 'user_provided'
    ) {
      throw new Error(
        `The goal evaluator endpoint "${evaluator.endpoint}" needs a key and an address held by the server.`,
      );
    }
    const response = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(evaluator.timeoutMs),
      headers: {
        ...resolveHeaders({ headers: endpoint.headers, stripUnresolved: true }),
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...(endpoint.addParams ?? {}),
        ...(evaluator.addParams ?? {}),
        model: evaluator.model,
        max_tokens: evaluator.maxOutputTokens,
        temperature: 0,
        stream: false,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!response.ok) {
      throw new Error(`The goal evaluator answered with status ${response.status}.`);
    }
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const content = body.choices?.[0]?.message?.content;
    return typeof content === 'string' ? content : '';
  };
}
