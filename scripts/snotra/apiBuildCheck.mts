/**
 * Fork (snotra) pre-push-api-build: the pre-push skips the config tests, the only static check
 * that built packages/api, so it never ran tsdown. Its `dts: { oxc: true }` refuses a declaration
 * that isolated declarations cannot infer (TS9007 and the like), which `tsc` accepts: on 30/12,
 * CI broke on a TS9007 the pre-push had passed. This check builds the API as CI does.
 */

export interface ApiBuildOutcome {
  ok: boolean;
  output?: string;
}

/** Runs the given workspace builds in dependency order; null when all pass. */
export type WorkspaceBuilder = (scripts: string[]) => Promise<ApiBuildOutcome | null>;

/** The API build and the packages its build resolves, in dependency order. */
export const API_BUILDS: string[] = ['build:data-provider', 'build:data-schemas', 'build:api'];

/** Paths that trigger the check: the API and the packages it imports, as in the Backend Unit Tests workflow. */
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
