import type { HostWait } from "../../libc/guest-imports";
import type { TransferResult } from "../../libc/files/types";
import { ExceptionName, GuestRaise } from "../exceptions";

interface DeviceTransfer {
  /** Moves some bytes, or waits for the other end. */
  readonly step: () => TransferResult | Promise<TransferResult>;
  /** Takes the count a step moved; true asks for another step. */
  readonly moved: (count: number) => boolean;
  readonly finish: () => number;
  readonly failure: string;
}

function settling(promise: Promise<TransferResult>): HostWait {
  let result: TransferResult | undefined;
  void promise.then((value) => {
    result = value;
  });
  return { wait: () => (typeof result === "object" ? result.wait() : result) };
}

/** Runs a transfer over a pipe or socket, parking the calling thread while the device is not ready. */
export async function runTransfer({
  step,
  moved,
  finish,
  failure,
}: DeviceTransfer): Promise<number | HostWait> {
  for (;;) {
    const first = await step();
    if (typeof first !== "number") {
      let parked: HostWait = first;
      const wait = (): number | undefined => {
        for (;;) {
          const count = parked.wait();
          if (typeof count !== "number") return undefined;
          if (count < 0 || !moved(count)) return finish();
          const next = step();
          if (typeof next === "number") parked = { wait: () => next };
          else parked = next instanceof Promise ? settling(next) : next;
        }
      };
      return { wait };
    }
    if (first < 0) throw new GuestRaise(ExceptionName.FileHandleOperation, failure);
    if (!moved(first)) return finish();
  }
}
