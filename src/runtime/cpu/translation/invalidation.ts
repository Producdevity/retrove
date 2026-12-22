import { PageBytes } from "./layout";
import type { Executable } from "./executable";
import type { ForeignPages, ForeignQueue } from "./foreign-pages";
import type { FunctionIndex } from "./function-index";
import type { GuestPages } from "./guest-pages";
import type { TierStatistics } from "./tier-statistics";
import type { Translator } from "./translator";

const THUMB_BIT = 1;
const pageOf = (address: number): number => Math.floor(address / PageBytes);

/** What a write to guest code reaches in a tier. */
export interface InvalidationParts {
  readonly foreign: ForeignPages;
  readonly foreignQueue: ForeignQueue;
  readonly executable: Executable | undefined;
  readonly pages: GuestPages;
  readonly translator: Translator;
  readonly index: FunctionIndex;
  readonly translated: Set<number>;
  readonly statistics: TierStatistics;
}

/**
 * Drops translations covering written guest memory; later entries retranslate from new bytes.
 * True when translated code was dropped, so work planned from the old bytes is stale.
 */
export function invalidateCode(parts: InvalidationParts, address: number, length: number): boolean {
  const { foreign, foreignQueue, executable, statistics } = parts,
    end = address + length;
  let dropped = false;
  for (let page = pageOf(address); page <= pageOf(end - 1); page++)
    if (foreign.remove(page)) {
      dropped = true;
      foreignQueue.forget(page);
      statistics.invalidations++;
    }
  if (!executable || end <= executable.codeStart || address >= executable.codeEnd) return dropped;
  for (const snapshot of parts.pages.snapshots(
    Math.max(address, executable.codeStart),
    Math.min(end, executable.codeEnd),
  ))
    parts.translator.patch(snapshot);
  for (const range of executable.ranges) {
    const start = range.start & ~THUMB_BIT;
    if (range.end <= address || start >= end || !parts.translated.has(range.start)) continue;
    parts.index.set(range, 0);
    parts.translated.delete(range.start);
    statistics.invalidations++;
  }
  return true;
}
