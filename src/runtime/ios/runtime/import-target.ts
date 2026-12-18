import type { Binding } from "../macho/fixups";
import type { HostFunction } from "./host-gates";

/** Unmapped pages for unresolved eager imports, so a dereference faults at its first use. */
const DEFERRED_BASE = 0x80000000;
const DEFERRED_PAGE = 4096;
const MAX_DEFERRED = 65536;

export interface ImportSources {
  readonly address: number | null | undefined;
  readonly host: HostFunction | undefined;
  readonly gate: (binding: Binding, host: HostFunction | undefined) => number;
  /** Eager imports with no definition, by name, mapped to their unmapped page. */
  readonly deferred: Map<string, number>;
}

/** Where one import binds; null leaves a missing weak symbol NULL. */
export function importTarget(b: Binding, sources: ImportSources): number | null {
  const { address, host, gate, deferred } = sources;
  if (address !== null && address !== undefined) return address;
  // A missing weak symbol reads as NULL; its lazy slots are only called, so they name it when called.
  if (!host && b.weak && b.mode !== "lazy") return null;
  // Unknown eager symbols may instead be data.
  if (!host && b.mode !== "lazy") {
    let page = deferred.get(b.name);
    if (page === undefined) {
      if (deferred.size >= MAX_DEFERRED) throw Error("Too many unresolved eager imports");
      page = DEFERRED_BASE + deferred.size * DEFERRED_PAGE;
      deferred.set(b.name, page);
    }
    return page;
  }
  return gate(b, host);
}
