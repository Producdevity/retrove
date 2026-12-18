import { write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";
import { MutexType } from "./mutex";
import { ProcessShared, ThreadError, type ThreadCpu } from "./thread-types";

const Protocol = { None: 0, Inherit: 1, Protect: 2 } as const;
const CEILING_LIMIT = 999;
interface MutexAttribute {
  type: number;
  pshared: number;
  protocol: number;
  ceiling: number;
}
const isShared = (value: number): boolean =>
  value === ProcessShared.Private || value === ProcessShared.Shared;

/** pthread_mutexattr_t and pthread_condattr_t; the attribute words stay in the host. */
export class SyncAttributes {
  readonly #mutex = new Map<number, MutexAttribute>();
  readonly #condition = new Map<number, number>();
  /** The mutex type an initialized attribute selects; undefined for an unknown attribute. */
  mutexType(pointer: number): number | undefined {
    return this.#mutex.get(pointer)?.type;
  }
  hasCondition(pointer: number): boolean {
    return this.#condition.has(pointer);
  }
  mutexImports(cpu: ThreadCpu) {
    const field =
      (key: keyof MutexAttribute) =>
      (a: GuestArguments): number => {
        const attribute = this.#mutex.get(a(0));
        if (!attribute || !a(1)) return ThreadError.Invalid;
        write32(cpu, a(1), attribute[key]);
        return 0;
      };
    const update =
      (key: keyof MutexAttribute, valid: (value: number) => boolean) =>
      (a: GuestArguments): number => {
        const attribute = this.#mutex.get(a(0));
        if (!attribute || !valid(a(1))) return ThreadError.Invalid;
        attribute[key] = a(1) | 0;
        return 0;
      };
    return {
      _pthread_mutexattr_init: (a: GuestArguments) => {
        this.#mutex.set(a(0), {
          type: MutexType.Normal,
          pshared: ProcessShared.Private,
          protocol: Protocol.None,
          ceiling: 0,
        });
        return 0;
      },
      _pthread_mutexattr_destroy: (a: GuestArguments) =>
        this.#mutex.delete(a(0)) ? 0 : ThreadError.Invalid,
      _pthread_mutexattr_gettype: field("type"),
      _pthread_mutexattr_settype: update("type", (type) => type <= MutexType.Recursive),
      _pthread_mutexattr_getpshared: field("pshared"),
      _pthread_mutexattr_setpshared: update("pshared", isShared),
      _pthread_mutexattr_getprotocol: field("protocol"),
      _pthread_mutexattr_setprotocol: update("protocol", (value) => value <= Protocol.Protect),
      _pthread_mutexattr_getprioceiling: field("ceiling"),
      _pthread_mutexattr_setprioceiling: update(
        "ceiling",
        (value) => Math.abs(value | 0) <= CEILING_LIMIT,
      ),
    };
  }
  conditionImports(cpu: ThreadCpu) {
    return {
      _pthread_condattr_init: (a: GuestArguments) => {
        this.#condition.set(a(0), ProcessShared.Private);
        return 0;
      },
      _pthread_condattr_destroy: (a: GuestArguments) =>
        this.#condition.delete(a(0)) ? 0 : ThreadError.Invalid,
      _pthread_condattr_getpshared: (a: GuestArguments) => {
        const value = this.#condition.get(a(0));
        if (value === undefined || !a(1)) return ThreadError.Invalid;
        write32(cpu, a(1), value);
        return 0;
      },
      _pthread_condattr_setpshared: (a: GuestArguments) => {
        if (!this.#condition.has(a(0)) || !isShared(a(1))) return ThreadError.Invalid;
        this.#condition.set(a(0), a(1));
        return 0;
      },
    };
  }
}
