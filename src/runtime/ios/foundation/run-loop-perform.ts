import { readString } from "../../memory/guest-memory";
import { doubleFromBits } from "../abi/scalars";
import type { Eventually } from "../libc/files/eventually";
import type { GuestArguments, HostMethod, HostResult } from "../objc/host";
import { RunLoopMode } from "./ports";
import type { QueuedCall, RunLoopHost, SelectorCall } from "./run-loop-host";
import { ThreadDeliveries, type Message } from "./thread-delivery";

const MS_PER_SECOND = 1000;
const MAIN_THREAD = 1;
const PERFORM_SELECTORS = [
  { name: "performSelector:", count: 0 },
  { name: "performSelector:withObject:", count: 1 },
  { name: "performSelector:withObject:withObject:", count: 2 },
];
const Perform = { Selector: 0, Object: 1 } as const;
const Delay = { Selector: 0, Object: 1, DelayLow: 2, DelayHigh: 3, Modes: 4 } as const;
const OnThread = { Selector: 0, Thread: 1, Object: 2, Wait: 3, Modes: 4 } as const;
const Ordered = { Selector: 0, Target: 1, Argument: 2, Modes: 4 } as const;
const MainThread = { Selector: 0, Object: 1, Wait: 2, Modes: 3 } as const;
const Cancel = { Target: 0, Selector: 1, Object: 2 } as const;

const DEFAULT_MODE: ReadonlySet<string> = new Set([RunLoopMode.Default]);
const COMMON_MODES: ReadonlySet<string> = new Set([RunLoopMode.Common]);

const isSelectorCall = (call: QueuedCall): call is SelectorCall => "target" in call;

export class SelectorQueue {
  readonly calls: QueuedCall[] = [];
  private readonly deliveries: ThreadDeliveries;
  constructor(private readonly host: RunLoopHost) {
    this.deliveries = new ThreadDeliveries({
      retain: host.retain,
      release: host.release,
      send: host.send,
      currentThread: () => this.currentThread(),
      covers: (loop, modes, mode) => host.commonModes.covers(loop, modes, mode),
    });
    this.install();
  }

  private currentThread(): number {
    return this.host.threads?.funcs._pthread_self() ?? MAIN_THREAD;
  }

  /** The modes an NSArray argument names. */
  private modes(array: number): ReadonlySet<string> {
    return new Set(this.host.modeNames(array));
  }

  /** Has the main thread send a message; without a mode there is nothing to do. */
  private deliver(
    { target, selector, argument, modes }: Message,
    wait: number,
  ): Promise<HostResult> | { wait(): number | undefined } | undefined {
    const { host } = this;
    if (!modes.size) return undefined;
    if (wait && this.currentThread() === MAIN_THREAD)
      return host.send(target, selector, [argument]);
    const call: SelectorCall = {
      target: host.retain(target),
      name: selector,
      arg: host.retain(argument),
      at: 0,
      modes,
      done: false,
    };
    this.calls.push(call);
    return wait ? { wait: () => (call.done ? 0 : undefined) } : undefined;
  }

  private async sameCall(call: SelectorCall, selector: number, arg: number): Promise<boolean> {
    if (call.name !== readString(this.host.cpu, selector)) return false;
    if (call.arg === arg) return true;
    return !!call.arg && !!arg && !!(await this.host.send(call.arg, "isEqual:", [arg]));
  }

  private async cancelCalls(
    target: number,
    matches: (call: SelectorCall) => Promise<boolean> | boolean | undefined,
  ): Promise<void> {
    for (const call of this.calls.slice()) {
      if (!isSelectorCall(call) || call.target !== target || !(await matches(call))) continue;
      if (this.take(call)) await this.finish(call);
    }
  }
  /** Takes the call out of the queue; false when a nested run or a cancel has done so already. */
  private take(call: QueuedCall): boolean {
    const index = this.calls.indexOf(call);
    if (index >= 0) this.calls.splice(index, 1);
    return index >= 0;
  }
  private async finish(call: SelectorCall): Promise<void> {
    call.done = true;
    await this.host.release(call.target);
    await this.host.release(call.arg);
  }
  /** Drops the calls left for a thread that has ended and its run loop, if it had one. */
  async forget(thread: number, loop: number | undefined): Promise<void> {
    await this.deliveries.forget(thread);
    if (loop === undefined) return;
    for (const call of this.calls.slice())
      if (isSelectorCall(call) && call.loop === loop && this.take(call)) await this.finish(call);
  }

  private install(): void {
    const { host } = this;
    for (const isMeta of [false, true]) {
      for (const { name, count } of PERFORM_SELECTORS)
        host.method("NSObject", isMeta, name, (self, a) =>
          host.send(
            self,
            readString(host.cpu, a(Perform.Selector)),
            Array.from({ length: count }, (_, index) => a(index + Perform.Object)),
          ),
        );
      for (const modes of ["", "inModes:"])
        host.method(
          "NSObject",
          isMeta,
          `performSelector:withObject:afterDelay:${modes}`,
          (self, a) => this.delay(self, a, modes ? this.modes(a(Delay.Modes)) : DEFAULT_MODE),
        );
      for (const modes of ["", "modes:"]) {
        host.method(
          "NSObject",
          isMeta,
          `performSelectorOnMainThread:withObject:waitUntilDone:${modes}`,
          (self, a) =>
            this.deliver(
              {
                target: self,
                selector: readString(host.cpu, a(MainThread.Selector)),
                argument: a(MainThread.Object),
                modes: modes ? this.modes(a(MainThread.Modes)) : COMMON_MODES,
              },
              a(MainThread.Wait),
            ),
        );
        host.method(
          "NSObject",
          isMeta,
          `performSelector:onThread:withObject:waitUntilDone:${modes}`,
          (self, a) =>
            this.performOnThread(self, a, modes ? this.modes(a(OnThread.Modes)) : COMMON_MODES),
        );
      }
    }
    this.installOrdered();
    this.installCancelling();
  }

  private installOrdered(): void {
    const { host } = this,
      loopMethod = (selector: string, run: HostMethod) =>
        host.method("NSRunLoop", false, selector, run);
    loopMethod("performSelector:target:argument:order:modes:", (self, a) => {
      this.calls.push({
        target: host.retain(a(Ordered.Target)),
        name: readString(host.cpu, a(Ordered.Selector)),
        arg: host.retain(a(Ordered.Argument)),
        at: 0,
        modes: this.modes(a(Ordered.Modes)),
        ordered: true,
        loop: self,
      });
    });
    loopMethod("cancelPerformSelector:target:argument:", (self, a) =>
      this.cancelCalls(
        a(Ordered.Target),
        (call) =>
          call.ordered &&
          call.loop === self &&
          this.sameCall(call, a(Ordered.Selector), a(Ordered.Argument)),
      ),
    );
    loopMethod("cancelPerformSelectorsWithTarget:", (self, a) =>
      this.cancelCalls(a(Cancel.Target), (call) => call.ordered && call.loop === self),
    );
  }

  private installCancelling(): void {
    const { host } = this;
    host.method("NSObject", true, "cancelPreviousPerformRequestsWithTarget:", (_, a) =>
      this.cancelCalls(a(Cancel.Target), (call) => call.delayed),
    );
    host.method(
      "NSObject",
      true,
      "cancelPreviousPerformRequestsWithTarget:selector:object:",
      (_, a) =>
        this.cancelCalls(
          a(Cancel.Target),
          (call) => call.delayed && this.sameCall(call, a(Cancel.Selector), a(Cancel.Object)),
        ),
    );
  }

  private delay(self: number, a: GuestArguments, modes: ReadonlySet<string>): void {
    const { host } = this;
    if (!modes.size) return;
    this.calls.push({
      target: host.retain(self),
      name: readString(host.cpu, a(Delay.Selector)),
      arg: host.retain(a(Delay.Object)),
      at: performance.now() + MS_PER_SECOND * doubleFromBits(a(Delay.DelayLow), a(Delay.DelayHigh)),
      modes,
      delayed: true,
      loop: host.runLoop(),
    });
  }

  private async performOnThread(
    self: number,
    a: GuestArguments,
    modes: ReadonlySet<string>,
  ): Promise<HostResult> {
    const { host } = this;
    const [thread, wait] = [a(OnThread.Thread), a(OnThread.Wait)];
    const message = {
      target: self,
      selector: readString(host.cpu, a(OnThread.Selector)),
      argument: a(OnThread.Object),
      modes,
    };
    if (await host.send(thread, "isMainThread")) return this.deliver(message, wait);
    if (!modes.size) return undefined;
    return this.deliveries.deliver(host.threadIdentity(thread), message, Boolean(wait));
  }

  pollThread(id: number, loop: number, mode: string): Eventually<boolean> {
    return this.deliveries.pump(id, loop, mode);
  }

  hasThreadSource(id: number, loop: number, mode: string): boolean {
    return this.deliveries.pending(id, loop, mode);
  }

  private inMode(call: QueuedCall, loop: number, mode: string): boolean {
    const { host } = this,
      selector = isSelectorCall(call) ? call : undefined,
      own = selector?.loop ?? host.runLoop(MAIN_THREAD);
    return own === loop && host.commonModes.covers(loop, selector?.modes ?? COMMON_MODES, mode);
  }

  /** The performance.now() time the next call of the mode is due; Infinity without one. */
  nextDue(loop: number, mode: string): number {
    let next = Infinity;
    if (!this.calls.length) return next;
    for (const call of this.calls)
      if (call.at < next && this.inMode(call, loop, mode)) next = call.at;
    return next;
  }

  /** Makes the calls that are due and tells whether one was a source, as delayed ones are not. */
  pumpDue(now: number, loop: number, mode: string): Eventually<boolean> {
    return this.nextDue(loop, mode) <= now && this.performAll(now, loop, mode);
  }
  private async performAll(now: number, loop: number, mode: string): Promise<boolean> {
    let delivered = false;
    for (const call of this.calls.filter((each) => this.inMode(each, loop, mode))) {
      if (call.at > now || !this.take(call)) continue;
      if (!isSelectorCall(call)) {
        if (!call.delayed) delivered = true;
        await call.run();
        continue;
      }
      if (!call.delayed && !call.ordered) delivered = true;
      try {
        await this.host.send(call.target, call.name, [call.arg]);
      } finally {
        await this.finish(call);
      }
    }
    return delivered;
  }
}
