import { StopState, type StateLayout } from "./layout";
import type { TranslatedTier } from "./tier";

/** A guest access nothing is mapped at, or a jump to such an address. */
export interface MemoryAccess {
  readonly address: number;
  readonly access: "read" | "write" | "fetch";
}
/** Such an access in translated code; the instruction at `pc` changed nothing. */
export interface TranslatedFault extends MemoryAccess {
  readonly reason: "fault";
  readonly pc: number;
}
/** The fault a state block records. */
export function translatedFault(view: DataView, L: StateLayout, pc: number): TranslatedFault {
  const write = view.getUint32(L.faultWrite, true) !== 0;
  return {
    reason: "fault",
    pc,
    address: view.getUint32(L.faultAddress, true),
    access: write ? "write" : "read",
  };
}
type TranslatedEntry = (pc: number) => number;
export type TranslatedRun =
  | { readonly reason: "budget" | "until"; readonly pc: number }
  | TranslatedFault
  | {
      readonly reason: "fallback";
      readonly pc: number;
      /** Start of the function that left because it does not translate the instruction at `pc`, or 0. */
      readonly lostIn: number;
    };
function translatedEntry(value: unknown): value is TranslatedEntry {
  return typeof value === "function";
}
/** Readies the state block for a run of `budget` budget points. */
function begin(tier: TranslatedTier, budget: number, baseDepth: number): void {
  const view = tier.pages.view,
    { layout } = tier;
  view.setUint32(layout.stopped, StopState.Running, true);
  view.setUint32(layout.lostIn, 0, true);
  view.setUint32(layout.depth, baseDepth, true);
  view.setInt32(layout.budget, budget, true);
}
/** Runs what is left at `start` of the IT block the CPU stopped in with state `it`, and on until the next budget point. */
export function runRestOfBlock(
  tier: TranslatedTier,
  cpu: { pc: number; it: number },
  it: number,
  { run, done }: ReturnType<TranslatedTier["restOfBlock"]>,
  start: number,
  baseDepth: number,
): TranslatedRun {
  if (!translatedEntry(run)) throw new Error("The rest of an IT block is not callable.");
  try {
    begin(tier, 1, baseDepth);
    const pc = run(start) >>> 0,
      { view } = tier.pages,
      stopped = view.getUint32(tier.layout.stopped, true);
    cpu.pc = pc;
    if (stopped === StopState.Fault) return translatedFault(view, tier.layout, pc);
    // A worker that needs this thread can end the run before its first instruction.
    if (pc === start && stopped === StopState.Budget) {
      cpu.it = it;
      return { reason: "budget", pc };
    }
    return pc === start ? { reason: "fallback", pc, lostIn: 0 } : { reason: "budget", pc };
  } finally {
    done();
  }
}
/**
 * Runs translated functions until the budget expires, `until` is reached, or execution leaves
 * translated code. A missing label means an entry the translation did not know; its function is
 * retranslated with that entry.
 */
export function runTranslated(
  tier: TranslatedTier,
  /** Receives the guest PC (with the Thumb bit) as translated code moves it. */
  bridge: { pc: number },
  start: number,
  until: number,
  budget: number,
  /** Call depth of the frames already on this stack (a host call running guest code). */
  baseDepth = 0,
): TranslatedRun {
  const { layout } = tier;
  begin(tier, budget, baseDepth);
  let pc = start;
  bridge.pc = pc;
  for (let entry = tier.enter(pc); entry; entry = tier.enter(pc)) {
    const entered = pc,
      run: unknown = tier.table.get(entry - 1);
    if (!translatedEntry(run)) throw new Error("Translated function table entry is not callable.");
    pc = run(pc) >>> 0;
    bridge.pc = pc;
    const stopped = tier.pages.view.getUint32(layout.stopped, true);
    if (stopped === StopState.Budget) return { reason: "budget", pc };
    if (stopped === StopState.Fault) return translatedFault(tier.pages.view, layout, pc);
    if (stopped === StopState.Unwind) {
      tier.pages.view.setUint32(layout.stopped, StopState.Running, true);
      tier.statistics.stackUnwinds++;
    }
    if (stopped === StopState.Exit) {
      const missing = layout.missingLabel;
      if (pc === entered || tier.pages.view.getUint32(missing, true) === pc)
        tier.discoveredEntry(pc);
      tier.pages.view.setUint32(missing, 0, true);
      break;
    }
    if (pc === until) return { reason: "until", pc };
  }
  if (pc === until) return { reason: "until", pc };
  return { reason: "fallback", pc, lostIn: tier.pages.view.getUint32(layout.lostIn, true) };
}
