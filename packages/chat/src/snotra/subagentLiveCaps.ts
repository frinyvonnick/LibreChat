/**
 * Fork (snotra): the caps of a subagent's live activity, the steps a panel shows while the turn
 * runs. Upstream keeps the last 100 parts within 64 KiB, so a child that wrote one long answer
 * or read a few pages lost every earlier step, and the panel showed only its last one. The saved
 * message keeps the whole child once the turn ends; these caps let the live view keep it too.
 *
 * The sizes of the parts are remembered per part object (parts are replaced, never changed in
 * place), so a new fragment measures only the parts it changed, not the whole history.
 */
export const SUBAGENT_LIVE_CONTENT_CAPS: {
  maxParts: number;
  maxEncodedBytes: number;
  maxEvictedToolCalls: number;
} = {
  /** Parts of one child kept live; past it the oldest go, their calls kept as evicted. */
  maxParts: 2_000,
  /** Encoded JSON bytes of those parts together. */
  maxEncodedBytes: 8 * 1024 * 1024,
  /**
   * Calls that left the live view, kept so the files they saved keep an owner: as many as the
   * view itself holds, so a call is not forgotten before the parts that came after it.
   */
  maxEvictedToolCalls: 2_000,
};

const encodedSizes = new WeakMap<object, number>();
const encoder = new TextEncoder();

/** The encoded JSON bytes of one part, measured once per part object. */
export function encodedPartBytes(part: unknown): number {
  if (part == null || typeof part !== 'object') {
    return encoder.encode(JSON.stringify(part)).byteLength;
  }
  const known = encodedSizes.get(part);
  if (known != null) {
    return known;
  }
  const size = encoder.encode(JSON.stringify(part)).byteLength;
  encodedSizes.set(part, size);
  return size;
}

/**
 * The newest parts that fit the caps, and the index of the first one kept. When the newest part
 * alone passes the byte cap, it is kept through `boundSingleton`, as upstream does, or dropped if
 * even that does not fit.
 */
export function keptLiveParts<Part>(
  parts: Part[],
  boundSingleton: (part: Part) => Part,
): { bounded: Part[]; offset: number } {
  const { maxParts, maxEncodedBytes } = SUBAGENT_LIVE_CONTENT_CAPS;
  const start = Math.max(0, parts.length - maxParts);
  let offset = parts.length;
  let totalBytes = 2;
  const newestFirst: Part[] = [];
  for (let index = parts.length - 1; index >= start; index -= 1) {
    const partBytes = encodedPartBytes(parts[index]);
    const separatorBytes = newestFirst.length === 0 ? 0 : 1;
    if (totalBytes + separatorBytes + partBytes > maxEncodedBytes) {
      if (newestFirst.length > 0) {
        break;
      }
      const singleton = [boundSingleton(parts[index])];
      if (encoder.encode(JSON.stringify(singleton)).byteLength > maxEncodedBytes) {
        return { bounded: [], offset: parts.length };
      }
      return { bounded: singleton, offset: index };
    }
    newestFirst.push(parts[index]);
    offset = index;
    totalBytes += separatorBytes + partBytes;
  }
  return { bounded: newestFirst.reverse(), offset };
}
