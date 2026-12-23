import type { GuestView } from "../../graphics/remote/guest-view";
import type { StateLayout } from "../translation/layout";
import type { WorkerControl } from "./channel";
import { LocalHeap } from "./heap-cache";
import { Forward, localImports, type LocalImport } from "./local-imports";
import type { StartMessage } from "./protocol";

const WORD_BYTES = 4;
const Register = { SP: 13, LR: 14 } as const;
const ARGUMENT_REGISTERS = 4;
const LOW_WORD = 0xffff_ffffn;
const HIGH_SHIFT = 32n;

/** The imports a worker answers itself, by the gate the main thread listed for each. */
export class LocalGates {
  readonly #imports = new Map<number, LocalImport>();
  constructor(
    start: StartMessage,
    private readonly guest: GuestView,
    control: WorkerControl,
    private readonly view: DataView,
    private readonly layout: () => StateLayout,
  ) {
    const heap = start.heap && new LocalHeap(start.heap, () => control.ring()),
      table = localImports(guest, { id: start.thread, timeOrigin: start.timeOrigin }, heap);
    for (const [pc, name] of start.imports) {
      const run = table.get(name);
      if (run) this.#imports.set(pc, run);
    }
  }
  has(pc: number): boolean {
    return this.#imports.has(pc);
  }
  /** Runs the import at gate `pc`; returns where to go on, or undefined to ask the main thread. */
  run(pc: number): number | undefined {
    const { view } = this,
      { registers } = this.layout();
    const register = (n: number) => view.getUint32(registers + WORD_BYTES * n, true);
    const value = this.#imports.get(pc)?.((n) =>
      n < ARGUMENT_REGISTERS
        ? register(n)
        : this.guest.read32(register(Register.SP) + WORD_BYTES * (n - ARGUMENT_REGISTERS)),
    );
    if (value === Forward) return undefined;
    if (typeof value === "bigint") {
      view.setUint32(registers, Number(value & LOW_WORD), true);
      view.setUint32(registers + WORD_BYTES, Number((value >> HIGH_SHIFT) & LOW_WORD), true);
    } else if (value !== undefined) view.setUint32(registers, value >>> 0, true);
    return register(Register.LR);
  }
}
