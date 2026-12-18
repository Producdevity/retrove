import { StateBytes, stateLayout } from "./layout";
import { RegisterBridge, type BridgeModule, type RegisterIds } from "./register-bridge";

const RunFast = 0x03000000;
const DoubleBase = 100;
export const layout = stateLayout(0, { arena: 0, mask: 0 }, { base: 0, start: 0, end: 0 });
export const Ids: RegisterIds = {
  core: Array.from({ length: 16 }, (_, k) => k),
  doubles: Array.from({ length: 32 }, (_, k) => DoubleBase + k),
  cpsr: 200,
  fpscr: 201,
  pc: 15,
  threadPointer: 202,
};

/** A register bridge over an in-memory state block and fake Unicorn registers holding `cpsr`. */
export function bridge(cpsr: number) {
  const view = new DataView(new ArrayBuffer(StateBytes));
  const written = new Map<number, number>();
  const read = new Map<number, number>([
    [Ids.cpsr, cpsr],
    [Ids.fpscr, RunFast],
  ]);
  const module: BridgeModule = {
    _uc_reg_read: () => 0,
    _uc_reg_write: () => 0,
    ERR_OK: 0,
    strerror: String,
  };
  const registers = {
    read: (id: number) => read.get(id) ?? 0,
    write: (id: number, value: number) => written.set(id, value),
  };
  return {
    bridge: new RegisterBridge(
      module,
      0,
      registers,
      Ids,
      () => layout,
      () => view,
    ),
    view,
    written,
  };
}
