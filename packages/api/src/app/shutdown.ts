import { logger } from '@librechat/data-schemas';
import type { Request, Response } from 'express';
import type { Server } from 'http';

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 60_000;
const MAX_SHUTDOWN_TIMEOUT_MS = 3_600_000;
const SIGNALS: NodeJS.Signals[] = ['SIGTERM', 'SIGINT', 'SIGQUIT', 'SIGHUP'];

export type ShutdownPhase = 'pre-drain' | 'post-drain';

export type ShutdownTaskOptions = {
  priority?: number;
  phase?: ShutdownPhase;
};

type ShutdownTask = {
  name: string;
  fn: () => void | Promise<void>;
  phase: ShutdownPhase;
  priority: number;
  registrationOrder: number;
};

export type ShutdownSettings = {
  /** Forced exit, counted from the signal. `SHUTDOWN_TIMEOUT_MS`, 60 000 by default. */
  timeoutMs: number;
  /** Time spent serving normally after the signal, while /health answers 503, so that a load
   *  balancer stops routing to this instance before it closes. `SHUTDOWN_UNROUTE_DELAY_MS`, 0 by
   *  default (upstream behaviour). */
  unrouteDelayMs: number;
  /** Time left to running generations before they are stopped, new ones being refused.
   *  `SHUTDOWN_GENERATION_GRACE_MS`, 0 by default (upstream behaviour). */
  generationGraceMs: number;
};

function readMilliseconds(
  environment: NodeJS.ProcessEnv,
  name: string,
  defaultValue: number,
  minimum: number,
): number {
  const raw = environment[name];
  if (raw === undefined || raw === '') {
    return defaultValue;
  }
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${name} must be an integer number of milliseconds`);
  }
  const value = Number(raw);
  if (value < minimum || value > MAX_SHUTDOWN_TIMEOUT_MS) {
    throw new Error(`${name} must be between ${minimum} and ${MAX_SHUTDOWN_TIMEOUT_MS}`);
  }
  return value;
}

/** Shutdown settings read from the environment; an invalid value throws rather than falling back. */
export function readShutdownSettings(environment: NodeJS.ProcessEnv): ShutdownSettings {
  const timeoutMs = readMilliseconds(
    environment,
    'SHUTDOWN_TIMEOUT_MS',
    DEFAULT_SHUTDOWN_TIMEOUT_MS,
    1,
  );
  const unrouteDelayMs = readMilliseconds(environment, 'SHUTDOWN_UNROUTE_DELAY_MS', 0, 0);
  if (unrouteDelayMs > 0 && unrouteDelayMs >= timeoutMs) {
    throw new Error('SHUTDOWN_UNROUTE_DELAY_MS must be shorter than SHUTDOWN_TIMEOUT_MS');
  }
  const generationGraceMs = readMilliseconds(environment, 'SHUTDOWN_GENERATION_GRACE_MS', 0, 0);
  if (generationGraceMs > 0 && unrouteDelayMs + generationGraceMs >= timeoutMs) {
    throw new Error(
      'SHUTDOWN_UNROUTE_DELAY_MS plus SHUTDOWN_GENERATION_GRACE_MS must be shorter than SHUTDOWN_TIMEOUT_MS',
    );
  }
  return { timeoutMs, unrouteDelayMs, generationGraceMs };
}

/** The settings read by `setupGracefulShutdown`. */
export function getShutdownSettings(): ShutdownSettings {
  return settings;
}

/** `/health`: 200 while serving, 503 once shutdown has started, so the instance leaves rotation. */
export function healthHandler(_req: Request, res: Response): void {
  if (isShuttingDown) {
    res.status(503).send('SHUTTING_DOWN');
    return;
  }
  res.status(200).send('OK');
}

let settings: ShutdownSettings = readShutdownSettings({});
const tasks: ShutdownTask[] = [];
let nextRegistrationOrder = 0;
let isShuttingDown = false;
let shutdownController = new AbortController();

/** Cancels fail-closed dependency waits when process shutdown begins. */
export function getShutdownSignal(): AbortSignal {
  return shutdownController.signal;
}
let httpServer: Server | null = null;
let forceExitTimer: NodeJS.Timeout | null = null;
let shutdownStartedAt: number | null = null;

/**
 * Register a cleanup task for graceful shutdown. Post-drain is the default phase.
 * Higher-priority tasks run first; tasks at the same priority retain registration order.
 * If one throws, subsequent tasks and the final exit are not blocked. Use this instead of
 * attaching `process.on('SIGTERM', ...)` handlers directly — multiple competing signal
 * handlers race with the HTTP drain because Node dispatches listeners in registration order
 * and any one of them can call `process.exit` before the HTTP server has finished closing.
 */
export function registerShutdownTask(
  name: string,
  fn: () => void | Promise<void>,
  options: ShutdownTaskOptions = {},
): void {
  const phase: ShutdownPhase = options.phase === 'pre-drain' ? 'pre-drain' : 'post-drain';
  const priority = Number.isFinite(options.priority) ? (options.priority ?? 0) : 0;
  tasks.push({ name, fn, phase, priority, registrationOrder: nextRegistrationOrder++ });
}

/** Whether graceful shutdown has started, for admission paths that must fail closed. */
/**
 * Milliseconds left before graceful shutdown force-exits, or `null` when not shutting down.
 * Lets a shutdown task spend the budget it actually has instead of guessing at a fixed cutoff.
 */
/**
 * Milliseconds since graceful shutdown began, or `null` when not shutting down. For a task whose
 * real deadline is imposed from outside this process — a cluster primary that force-exits the
 * whole group on its own timer — this is what lets it measure against that deadline instead.
 */
export function getShutdownElapsedMs(): number | null {
  if (shutdownStartedAt == null) {
    return null;
  }
  return Math.max(0, Date.now() - shutdownStartedAt);
}

export function getRemainingShutdownMs(): number | null {
  if (shutdownStartedAt == null) {
    return null;
  }
  return Math.max(0, settings.timeoutMs - (Date.now() - shutdownStartedAt));
}

export function getClusterShutdownBudgetMs({
  deadlineAt,
  forceExitMs,
  remainingMs = getRemainingShutdownMs(),
  elapsedMs = getShutdownElapsedMs(),
  now = Date.now(),
}: {
  deadlineAt: number | null;
  forceExitMs: number;
  remainingMs?: number | null;
  elapsedMs?: number | null;
  now?: number;
}): number | null {
  if (remainingMs == null || elapsedMs == null) {
    return null;
  }
  return Math.min(remainingMs, deadlineAt == null ? forceExitMs - elapsedMs : deadlineAt - now);
}

export function isShutdownInProgress(): boolean {
  return isShuttingDown;
}

/**
 * Wires SIGTERM, SIGINT, SIGQUIT, and SIGHUP to a graceful shutdown
 * sequence: initiate HTTP server close to stop accepting new connections,
 * run pre-drain tasks while in-flight requests settle, await the HTTP drain,
 * run post-drain tasks, then `process.exit(0)`. After
 * SHUTDOWN_TIMEOUT_MS the process is force-exited with code 1 — a
 * safety net for long-lived connections such as SSE streams that may
 * not finish in time.
 */
export function setupGracefulShutdown(server: Server): void {
  settings = readShutdownSettings(process.env);
  httpServer = server;
  for (const signal of SIGNALS) {
    process.on(signal, () => {
      void shutdown(signal);
    });
  }
}

/**
 * @internal Reset module state for tests. Not part of the public API.
 */
export function __resetShutdownStateForTests(): void {
  tasks.length = 0;
  nextRegistrationOrder = 0;
  isShuttingDown = false;
  shutdownController = new AbortController();
  shutdownStartedAt = null;
  httpServer = null;
  settings = readShutdownSettings({});
  /** A drain that never settles leaves this armed. It is `unref`'d, so it does
   *  not hold the process open — but it does fire if anything else keeps the
   *  process alive past the timeout, exiting a suite that had long since moved
   *  on with code 1 and no attributable failure. */
  clearForceExitTimer();
}

async function runShutdownTasks(phase: ShutdownPhase): Promise<boolean> {
  const orderedTasks = tasks
    .filter((task) => task.phase === phase)
    .sort(
      (left, right) =>
        right.priority - left.priority || left.registrationOrder - right.registrationOrder,
    );

  let failed = false;
  for (const task of orderedTasks) {
    try {
      logger.info(`Running ${phase} shutdown task: ${task.name}`);
      await task.fn();
    } catch (err) {
      failed = true;
      logger.error(`Shutdown task "${task.name}" failed:`, err);
    }
  }
  return failed;
}

function clearForceExitTimer(): void {
  if (forceExitTimer) {
    clearTimeout(forceExitTimer);
    forceExitTimer = null;
  }
}

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  shutdownController.abort();
  shutdownStartedAt = Date.now();
  logger.info(`Received ${signal}, draining HTTP server...`);

  /** Owned locally so a late `finally` from a superseded drain cannot clear the
   *  safety net belonging to a shutdown that started after it. */
  const { timeoutMs, unrouteDelayMs } = settings;
  const forceExit = setTimeout(() => {
    logger.warn(`Graceful shutdown exceeded ${timeoutMs}ms, forcing exit`);
    process.exit(1);
  }, timeoutMs);
  forceExit.unref();
  forceExitTimer = forceExit;

  let exitCode = 0;

  try {
    if (unrouteDelayMs > 0) {
      // Keep accepting and serving while /health answers 503: the load balancer drops this
      // instance from rotation before the listen socket closes, so no request is refused.
      logger.info(
        `Serving ${unrouteDelayMs}ms more while the load balancer unroutes this instance`,
      );
      await new Promise<void>((resolve) => setTimeout(resolve, unrouteDelayMs));
    }
    const serverClosePromise = closeHttpServer().catch((err) => {
      logger.error('Error closing HTTP server during graceful shutdown:', err);
      exitCode = 1;
    });

    if (await runShutdownTasks('pre-drain')) exitCode = 1;
    await serverClosePromise;
    if (await runShutdownTasks('post-drain')) exitCode = 1;
  } finally {
    clearTimeout(forceExit);
    if (forceExitTimer === forceExit) {
      forceExitTimer = null;
    }
  }

  logger.info('Graceful shutdown complete, exiting');
  process.exit(exitCode);
}

function closeHttpServer(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!httpServer || !httpServer.listening) {
      // SIGTERM can arrive during startup before the listen socket is open,
      // in which case there is nothing to drain. Node also surfaces this as
      // an ERR_SERVER_NOT_RUNNING error in the close callback — treated
      // below as a successful close so a routine shutdown doesn't trip
      // orchestrator restart/backoff with exit code 1.
      resolve();
      return;
    }
    httpServer.close((err) => {
      if (!err || (err as NodeJS.ErrnoException).code === 'ERR_SERVER_NOT_RUNNING') {
        resolve();
        return;
      }
      reject(err);
    });
  });
}
