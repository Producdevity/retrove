import { PageBytes } from "./layout";
import type { BlockRests } from "./block-rests";
import type { CodeWindows } from "./code-windows";
import type { Executable } from "./executable";
import type { ForeignPages, ForeignQueue } from "./foreign-pages";
import type { FunctionIndex } from "./function-index";
import type { GuestPages } from "./guest-pages";
import type { TierStatistics } from "./tier-statistics";
import type { Translator } from "./translator";
import type { CodeSnapshot } from "./translation-job";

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
  readonly rests: BlockRests;
  readonly windows: CodeWindows;
  readonly statistics: TierStatistics;
}

/**
 * Drops translations covering written guest memory; later entries retranslate from new bytes.
 * True when the write reached the executable, so jobs built from its older bytes are stale. Jobs
 * for other pages carry their bytes; `unchanged` tells whether those still hold.
 */
export function invalidateCode(parts: InvalidationParts, address: number, length: number): boolean {
  const { foreign, foreignQueue, executable, statistics } = parts,
    end = address + length;
  parts.rests.forget(address, end);
  for (let page = pageOf(address); page <= pageOf(end - 1); page++)
    if (foreign.remove(page)) {
      foreignQueue.forget(page);
      statistics.invalidations++;
    }
  if (!executable || end <= executable.codeStart || address >= executable.codeEnd) return false;
  for (const snapshot of parts.pages.snapshots(
    Math.max(address, executable.codeStart),
    Math.min(end, executable.codeEnd),
  ))
    parts.translator.patch(snapshot);
  parts.windows.forget(address, end);
  for (const range of executable.ranges) {
    const start = range.start & ~THUMB_BIT;
    if (range.end <= address || start >= end || !parts.translated.has(range.start)) continue;
    parts.index.set(range, 0);
    parts.translated.delete(range.start);
    statistics.invalidations++;
  }
  return true;
}

/** Whether guest memory still holds, mapped, every byte a job was built from. */
export function unchanged(pages: GuestPages, snapshots: readonly CodeSnapshot[]): boolean {
  return snapshots.every((snapshot) => {
    const now = new Uint8Array(snapshot.bytes.length);
    return pages.read(snapshot.start, now) && now.every((byte, k) => byte === snapshot.bytes[k]);
  });
}
