/**
 * Fork (snotra) pre-push-api-build: the pre-push skips the config tests, the only static check
 * that built packages/api, so it never ran tsdown. Its `dts: { oxc: true }` refuses a declaration
 * that isolated declarations cannot infer (TS9007 and the like), which `tsc` accepts: on 30/12,
 * CI broke on a TS9007 the pre-push had passed. This check builds the API as CI does.
 *
 * The build runs in the planned-build phase of scripts/static-checks.mts, before the checks: the
 * report shows the check at 0.0s, while the three builds cost up to about 114 s from cold.
 *
 * The list and the outcome type below repeat CONFIG_TEST_BUILDS and CheckOutcome of
 * scripts/static-checks.mts on purpose: that file is upstream's, and importing from it would run
 * its main. Keeping the fork's side here leaves a few seams there, so upstream merges stay small.
 */

/** Same shape as CheckOutcome in scripts/static-checks.mts. */
export interface ApiBuildOutcome {
  ok: boolean;
  output?: string;
}

/** Runs the given workspace builds (scripts/static-checks.mts `buildWorkspaces`); null when all pass. */
export type WorkspaceBuilder = (scripts: string[]) => Promise<ApiBuildOutcome | null>;

/**
 * The API build and the packages its build resolves. The order they run in comes from BUILD_ORDER
 * and BUILD_DEPS of scripts/static-checks.mts, not from this list.
 */
export const API_BUILDS: string[] = ['build:data-provider', 'build:data-schemas', 'build:api'];

/**
 * Paths that trigger the check: the API and the packages it imports, as in the Backend Unit Tests
 * workflow. The repository has no root tsconfig, packages/api/tsconfig.json extends none, and
 * tsdown reads nothing under config/: a change elsewhere cannot change what tsdown builds.
 */
export const API_BUILD_PATHS: string[] = [
  'packages/data-provider/**',
  'packages/data-schemas/**',
  'packages/api/**',
  'package.json',
  'package-lock.json',
  '.github/workflows/backend-review.yml',
  '.github/actions/package-builds/**',
  '!**.md',
];

/** Builds the API; a failed build fails the check with its output. */
export async function runApiBuild(build: WorkspaceBuilder): Promise<ApiBuildOutcome> {
  return (await build(API_BUILDS)) ?? { ok: true };
}
