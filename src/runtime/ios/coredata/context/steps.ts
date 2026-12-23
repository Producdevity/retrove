import { GuestRaise } from "../../foundation/exceptions";
import type { GuestArguments, GuestJump, HostResult } from "../../objc/host";
import { requiredGate } from "../../objc/runtime-types";
import type { CdHost } from "../host";

const MAIN_QUEUE = 0;
const RESULT_REGISTER = 0;
interface Step {
  readonly ready: () => boolean;
  readonly next: () => HostResult | Promise<HostResult>;
}

/** Host work in steps, between which its thread waits while others go on. */
export class Steps {
  readonly #steps = new Map<number, Step>();
  #last = 0;
  constructor(private readonly host: CdHost) {}

  /** Has the calling thread wait until `ready`, then go on with `next`, whose result the app gets. */
  waitThen(ready: Step["ready"], next: Step["next"]): GuestJump {
    const jump = this.#gate();
    this.host.core.guest.cpu.setReg(RESULT_REGISTER, this.#add({ ready, next }));
    return { jump };
  }
  /** Does work on the main thread as a block of the main queue. */
  onMain(work: () => Promise<void>): void {
    const step = this.#add({ ready: () => true, next: work });
    this.host.core.late.dispatch().enqueueFunction(MAIN_QUEUE, this.#gate(), [step]);
  }
  #add(step: Step): number {
    this.#steps.set(++this.#last, step);
    return this.#last;
  }
  #gate(): number {
    const gate = requiredGate(this.host.core.options.hostGate);
    return gate({ library: "CoreData", name: "next step" }, (args) => this.#enter(args));
  }
  async #enter(args: GuestArguments): Promise<HostResult> {
    const token = args(0),
      step = this.#steps.get(token);
    if (!step) throw new Error("Unknown step of a Core Data call");
    // The thread comes back here with the wait's value as the argument.
    const again = { again: true, wait: () => (step.ready() ? token : undefined) };
    if (!step.ready()) return again;
    this.#steps.delete(token);
    try {
      return await step.next();
    } catch (error) {
      if (error instanceof GuestRaise) return this.#raise(error);
      throw error;
    }
  }
  #raise({ exception, reason }: GuestRaise): Promise<HostResult> {
    const { core, string } = this.host;
    return core.messenger.send(core.registry.names.get("NSException") ?? 0, "raise:format:", [
      ...[string(exception), string("%@"), string(reason)],
    ]);
  }
}
