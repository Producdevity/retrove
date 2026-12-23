import { write32 } from "../../../memory/guest-memory";
import type { ThreadControl } from "../../threads/thread-control";
import type { ThreadCpu } from "../../threads/thread-types";
import { IntervalTimers } from "./timers";
import type { HostGate } from "../../objc/runtime-types";
import type { SystemImport } from "../system/types";
import { SignalDelivery } from "./delivery";
import { actionImports, maskImports, sendImports, setImports, waitImports } from "./imports";
import { SignalStacks } from "./stacks";
import { SignalTable } from "./table";

export interface GuestSignals {
  readonly funcs: Record<string, SystemImport>;
  readonly delivery: SignalDelivery;
  readonly table: SignalTable;
}

/** The guest's signals: dispositions, masks, handlers on its threads and calls that wait for one. */
export function guestSignals(
  cpu: ThreadCpu,
  control: ThreadControl,
  errno: number,
  hostGate: HostGate,
): GuestSignals {
  const table = new SignalTable((thread, mask) => {
    control.keepMask(thread, mask);
  });
  const stacks = new SignalStacks(cpu);
  const gate = hostGate({ name: "signal return", library: "Retrove" }, () => delivery.finish());
  const timers = new IntervalTimers();
  const delivery: SignalDelivery = new SignalDelivery({
    cpu,
    control,
    table,
    stacks,
    errno,
    returnAddress: gate,
    timers,
  });
  const fail = (code: number): number => {
    write32(cpu, errno, code);
    return -1;
  };
  const services = { cpu, errno, control, table, delivery };
  control.watch({
    started: (thread, creator) => {
      table.inherit(thread, creator);
    },
    ended: (thread) => {
      table.forget(thread);
      stacks.forget(thread);
      delivery.forget(thread);
    },
  });
  return {
    table,
    delivery,
    funcs: {
      ...setImports(cpu, fail),
      ...maskImports(services, fail),
      ...actionImports(services, fail),
      ...sendImports(services, fail),
      ...waitImports(services, fail),
      ...timers.imports(cpu, fail),
      ...stacks.imports(errno, () => control.current.id),
    },
  };
}
