import { doubleFromBits, doubleWords } from "../../abi/scalars";
import type { HostRepeat, HostResult } from "../../objc/host";
import type { ExtrasHost } from "./extras-host";
import { endingBy } from "../../threads/timed-wait";
import type { ThreadWait } from "../../threads/thread-types";
import { PortContext } from "./port-context";

export const MESSAGE_PORT_CLASS = "CFMessagePort";
/** CFMessagePortSendRequest results. */
const Status = {
  Success: 0,
  ReceiveTimeout: -2,
  Invalid: -3,
  BecameInvalid: -5,
} as const;
const Request = {
  Remote: 0,
  Message: 1,
  Data: 2,
  ReceiveTimeout: 5,
  ReceiveTimeoutHigh: 6,
  ReplyMode: 7,
  Reply: 8,
} as const;
const MILLISECONDS_PER_SECOND = 1000;
type Arguments = (index: number) => number;

interface Reply {
  done: boolean;
  /** The data the receiver answered with, owned by the request. */
  data: number;
  /** The run loop source that ends the sender's wait. */
  readonly source: number;
}
interface Message {
  readonly id: number;
  /** An immutable copy of the data that was sent, or 0. */
  readonly data: number;
  readonly reply: Reply | undefined;
}
interface Pending extends Reply {
  readonly remote: number;
  readonly deadline: number;
  parked: boolean;
}
export interface MessagePort {
  readonly local: boolean;
  name: string;
  readonly context: PortContext;
  readonly callout: number;
  /** For a remote port, the local port of the same name. */
  readonly peer: number;
  readonly messages: Message[];
  invalidation: number;
  source: number;
  queue: number;
  valid: boolean;
}

/**
 * CFMessagePorts that exchange messages inside the app. Other processes, whose ports an app
 * would find by name on a device, do not exist here.
 */
export class MessagePorts {
  readonly #ports = new Map<number, MessagePort>();
  /** The requests of each thread that wait for a reply, the innermost last. */
  readonly #requests = new Map<number, Pending[]>();
  readonly #class: number;
  #delivery = 0;

  constructor(private readonly host: ExtrasHost) {
    const { cf } = host;
    this.#class = cf.hostClass(MESSAGE_PORT_CLASS, "NSObject");
    cf.method(MESSAGE_PORT_CLASS, false, "dealloc", async (self) => {
      await this.invalidate(self);
      this.#ports.delete(self);
      cf.destroy(self);
    });
  }
  get(self: number): MessagePort | undefined {
    return this.#ports.get(self);
  }
  #named(name: string, local: boolean): number | undefined {
    if (!name) return undefined;
    for (const [self, port] of this.#ports)
      if (port.valid && port.local === local && port.name === name) return self;
    return undefined;
  }
  /** The local port of this name and whether it was there before; both are the caller's to release. */
  async createLocal(
    name: string,
    callout: number,
    context: number,
  ): Promise<{ port: number; existed: boolean }> {
    const known = this.#named(name, true);
    if (known !== undefined) return { port: this.host.cf.retain(known), existed: true };
    const held = await PortContext.copy(this.host.cf, context);
    // Another thread can have made the port while the app retained the info.
    const made = this.#named(name, true);
    if (made !== undefined) {
      this.host.cf.retain(made);
      await held.release();
      return { port: made, existed: true };
    }
    return {
      port: this.#add({ local: true, name, callout, context: held, peer: 0 }),
      existed: false,
    };
  }
  async createRemote(name: string): Promise<number> {
    const known = this.#named(name, false);
    if (known !== undefined) return this.host.cf.retain(known);
    const peer = this.#named(name, true);
    if (peer === undefined) return 0;
    const context = await PortContext.copy(this.host.cf, 0);
    return this.#add({ local: false, name, callout: 0, context, peer });
  }
  #add(port: Pick<MessagePort, "local" | "name" | "callout" | "context" | "peer">): number {
    const self = this.host.cf.alloc(this.#class);
    const state = { messages: [], invalidation: 0, source: 0, queue: 0, valid: true };
    this.#ports.set(self, { ...port, ...state });
    return self;
  }
  rename(self: number, name: string): boolean {
    const port = this.#ports.get(self);
    if (!port?.valid || !port.local || !name) return false;
    const holder = this.#named(name, true);
    if (holder !== undefined && holder !== self) return false;
    port.name = name;
    return true;
  }
  /** The one run loop source of a local port, retained for the caller. */
  source(self: number): number {
    const port = this.#ports.get(self);
    if (!port?.valid || !port.local || port.queue) return 0;
    port.source ||= this.host.sources.createHost(() => this.#deliver(self));
    if (port.messages.length) this.host.sources.signal(port.source);
    return this.host.cf.retain(port.source);
  }
  async setQueue(self: number, queue: number): Promise<void> {
    const port = this.#ports.get(self);
    if (!port?.valid || !port.local || port.source) return;
    const before = port.queue;
    if (queue) this.host.dispatch().retainQueue(queue);
    port.queue = queue;
    if (before) await this.host.dispatch().releaseQueue(before);
    if (queue) for (const _ of port.messages) this.#wake(self, port);
  }
  async setInvalidation(self: number, callout: number): Promise<void> {
    const port = this.#ports.get(self);
    if (!port) return;
    if (port.valid) port.invalidation = callout;
    else if (callout) await this.host.cf.callGuest(callout, [self, port.context.info]);
  }
  async invalidate(self: number): Promise<void> {
    const port = this.#ports.get(self),
      { cf, sources } = this.host;
    if (!port?.valid) return;
    port.valid = false;
    if (port.invalidation) await cf.callGuest(port.invalidation, [self, port.context.info]);
    port.invalidation = 0;
    if (port.source) {
      await sources.invalidate(port.source);
      await cf.release(port.source);
      port.source = 0;
    }
    if (port.queue) await this.host.dispatch().releaseQueue(port.queue);
    port.queue = 0;
    for (const { data, reply } of port.messages.splice(0)) {
      if (data) await cf.release(data);
      if (reply) sources.signal(reply.source);
    }
    await port.context.release();
    // The kernel tells the other end that the port is gone.
    for (const [remote, { peer }] of [...this.#ports])
      if (peer === self) await this.invalidate(remote);
  }

  #wake(self: number, port: MessagePort): void {
    if (port.source) this.host.sources.signal(port.source);
    if (!port.queue) return;
    this.#delivery ||= this.host.cf.hostGate({ name: "message port event" }, async (a) => {
      await this.#deliver(a(0));
      await this.host.cf.release(a(0));
    });
    this.host.dispatch().enqueueFunction(port.queue, this.#delivery, [this.host.cf.retain(self)]);
  }
  /** Gives the port's callback its next message and hands what it returns to the sender. */
  async #deliver(self: number): Promise<void> {
    const port = this.#ports.get(self),
      { cf, sources } = this.host;
    // An invalidation under way drops the messages.
    const message = port?.valid ? port.messages.shift() : undefined;
    if (!port || !message) return;
    if (port.messages.length && port.source) sources.signal(port.source);
    const { id, data, reply } = message;
    cf.retain(self);
    try {
      const answer = port.callout
        ? await port.context.use((info) => cf.callGuest(port.callout, [self, id, data, info]))
        : 0;
      if (reply && !reply.done) {
        reply.done = true;
        reply.data = answer;
        sources.signal(reply.source);
      } else if (answer) await cf.release(answer);
    } finally {
      if (data) await cf.release(data);
      await cf.release(self);
    }
  }

  /** Sends one message; with a reply mode, runs the thread's run loop in it until the answer. */
  async send(a: Arguments): Promise<HostResult | HostRepeat> {
    const requests = this.#requests.get(this.host.threadId()) ?? [];
    const last = requests.at(-1);
    if (last?.parked) return this.#await(last, a);
    const remote = a(Request.Remote),
      port = this.#ports.get(remote);
    const target = port && !port.local ? this.#ports.get(port.peer) : port;
    if (!port?.valid || !target?.valid) return Status.Invalid;
    const { cf, sources } = this.host;
    const copy = a(Request.Data) ? await cf.send(a(Request.Data), "copy") : 0;
    const mode = a(Request.ReplyMode);
    const seconds = doubleFromBits(a(Request.ReceiveTimeout), a(Request.ReceiveTimeoutHigh));
    const pending: Pending | undefined = mode
      ? {
          remote: cf.retain(remote),
          deadline: Date.now() + Math.max(0, seconds) * MILLISECONDS_PER_SECOND,
          done: false,
          data: 0,
          source: sources.createHost(async () => undefined),
          parked: false,
        }
      : undefined;
    target.messages.push({ id: a(Request.Message), data: Number(copy), reply: pending });
    this.#wake(port.local ? remote : port.peer, target);
    if (!pending) return Status.Success;
    await sources.add(cf.getRunLoop(), pending.source, mode);
    this.#requests.set(this.host.threadId(), [...requests, pending]);
    return this.#await(pending, a);
  }
  /** Runs the reply mode until there is a reply, the time is up or the port is gone. */
  async #await(pending: Pending, a: Arguments): Promise<HostResult | HostRepeat> {
    const run = this.host.functions["_CFRunLoopRunInMode"];
    pending.parked = false;
    while (run && !pending.done && this.#ports.get(pending.remote)?.valid) {
      const left = pending.deadline - Date.now();
      if (left <= 0) break;
      const words = [a(Request.ReplyMode), ...doubleWords(left / MILLISECONDS_PER_SECOND), 1];
      const result = await run((index) => words[index] ?? 0);
      if (typeof result !== "object" || !("wait" in result)) continue;
      pending.parked = true;
      const inner: ThreadWait = result;
      const poll = () => (inner.wait() === undefined ? undefined : pending.remote);
      return { again: true, wait: endingBy(poll, inner.wait.until) };
    }
    return this.#finish(pending, a(Request.Reply));
  }
  async #finish(pending: Pending, output: number): Promise<number> {
    const { cf, sources, threadId } = this.host;
    const requests = this.#requests.get(threadId()) ?? [];
    this.#requests.set(
      threadId(),
      requests.filter((request) => request !== pending),
    );
    const valid = this.#ports.get(pending.remote)?.valid;
    const answered = pending.done;
    // A later answer finds the request closed and is dropped.
    pending.done = true;
    await sources.invalidate(pending.source);
    await cf.release(pending.source);
    await cf.release(pending.remote);
    if (output) cf.write(output, pending.data);
    else if (pending.data) await cf.release(pending.data);
    if (answered) return Status.Success;
    return valid ? Status.ReceiveTimeout : Status.BecameInvalid;
  }
}
