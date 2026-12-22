import type { GuestCall } from "../ios/objc/runtime-types";
import { read32, type GuestMemory } from "../memory/guest-memory";

const TERMINATE_HANDLER = "___cxa_terminate_handler";
const NEW_HANDLER = "___cxa_new_handler";
const UNEXPECTED = "__ZSt10unexpectedv";

/** The handlers a guest installs with set_terminate, set_unexpected and set_new_handler. */
export class GuestHandlers {
  #exports: ReadonlyMap<string, number> | undefined;
  #defaultTerminate = 0;
  constructor(
    private readonly memory: GuestMemory,
    private readonly nested: GuestCall,
  ) {}
  adopt(exports: ReadonlyMap<string, number>): void {
    this.#exports = exports;
    this.#defaultTerminate = this.#word(TERMINATE_HANDLER);
  }
  #word(symbol: string): number {
    const address = this.#exports?.get(symbol);
    return address ? read32(this.memory, address) : 0;
  }
  newHandler(): number {
    return this.#word(NEW_HANDLER);
  }
  /** Runs the app's terminate handler, if it set one, before the run ends with `error`. */
  async terminate(error: Error): Promise<never> {
    const handler = this.#word(TERMINATE_HANDLER);
    if (handler && handler !== this.#defaultTerminate) await this.nested(handler, []);
    throw error;
  }
  /** Calls std::unexpected, whose handler may leave by throwing another exception. */
  async unexpected(): Promise<never> {
    const entry = this.#exports?.get(UNEXPECTED);
    if (entry) await this.nested(entry, []);
    throw new Error("Guest C++ exception violated a dynamic exception specification");
  }
}
