/**
 * Fork (snotra) typecheck-heap-8-gb: tsc of packages/api ran out of heap near 4 GB in a
 * pre-push and peaks near 6.4 GB, so tsc gets 8 GB unless NODE_OPTIONS already sets a heap size.
 */

const TSC_HEAP_MEBIBYTES = 8192;
/** Node accepts dashes and underscores in V8 flags: `--max-old-space-size` and `--max_old_space_size`. */
const HEAP_SIZE_OPTION = /--max[-_]old[-_]space[-_]size=/;

/** Node options for tsc: an 8 GB heap, unless NODE_OPTIONS already sets one. */
export function tscNodeOptions(nodeOptions: string | undefined): string[] {
  return HEAP_SIZE_OPTION.test(nodeOptions ?? '')
    ? []
    : [`--max-old-space-size=${TSC_HEAP_MEBIBYTES}`];
}
