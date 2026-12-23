import type { Eventually } from "../../libc/files/eventually";
import { ExceptionName, GuestRaise } from "../exceptions";
import { OperationClass, type OperationHost, pointer } from "./host";
interface Invocation {
  /** The object the message goes to, or the NSInvocation to invoke. */
  readonly target: number;
  readonly selector: string;
  readonly argument: number;
  readonly prepared?: boolean;
}
const DEFAULT_THREAD_PRIORITY = 0.5;
interface Operation {
  state: "ready" | "executing" | "finished";
  cancelled: boolean;
  priority: number;
  threadPriority: number;
  readonly dependencies: Set<number>;
  invocation?: Invocation;
  result: number;
  voidResult?: boolean;
  completion: number;
  name: number;
  readonly blocks: number[];
}
const refused = (reason: string): GuestRaise =>
  new GuestRaise(ExceptionName.InvalidArgument, `*** -[NSOperation start]: ${reason}`);
export class Operations {
  private readonly states = new Map<number, Operation>();
  constructor(
    private readonly host: OperationHost,
    /** Hears of an operation that ended or may have become ready, before a completion block runs. */
    private readonly settled: (self: number, lingers: boolean) => Eventually<unknown>,
  ) {}
  get(self: number): Operation {
    let operation = this.states.get(self);
    if (!operation) {
      operation = {
        state: "ready",
        cancelled: false,
        priority: 0,
        threadPriority: DEFAULT_THREAD_PRIORITY,
        dependencies: new Set(),
        result: 0,
        completion: 0,
        name: 0,
        blocks: [],
      };
      this.states.set(self, operation);
    }
    return operation;
  }
  async ready(self: number): Promise<boolean> {
    const state = this.get(self);
    if (state.cancelled) return true;
    for (const dependency of state.dependencies) {
      this.host.retain(dependency);
      const finished = await this.host.send(dependency, "isFinished");
      await this.host.release(dependency);
      // Another thread may have removed it meanwhile.
      if (!finished && state.dependencies.has(dependency)) return false;
    }
    return true;
  }
  addDependency(self: number, dependency: number): void {
    if (self === dependency || !this.host.isKind(dependency, OperationClass.Base))
      throw new Error("Invalid operation dependency.");
    const state = this.get(self);
    if (!state.dependencies.has(dependency)) state.dependencies.add(this.host.retain(dependency));
  }
  async removeDependency(self: number, dependency: number): Promise<void> {
    if (!this.get(self).dependencies.delete(dependency)) return;
    await this.host.release(dependency);
    await this.settled(self, false);
  }
  cancel(self: number): Eventually<unknown> {
    const state = this.get(self);
    state.cancelled = true;
    return state.dependencies.size ? this.settled(self, false) : undefined;
  }
  async start(self: number): Promise<void> {
    const state = this.get(self);
    if (state.state === "finished") return;
    const ready = await this.host.send(self, "isReady");
    if (state.state !== "ready") throw refused("receiver is already executing");
    if (!ready) throw refused("receiver is not yet ready to execute");
    if (!state.cancelled) {
      state.state = "executing";
      try {
        await this.host.send(self, "main");
      } finally {
        state.state = "finished";
      }
    }
    await this.finish(self, state);
  }
  /** Runs the completion block once; iOS clears it afterwards. */
  private async finish(self: number, state: Operation): Promise<void> {
    state.state = "finished";
    this.host.retain(self);
    try {
      const block = state.completion;
      state.completion = 0;
      await this.settled(self, block !== 0);
      if (!block) return;
      await this.host.blocks.call(block);
      await this.host.blocks.release(block);
    } finally {
      await this.host.release(self);
    }
  }
  async initializeInvocation(
    self: number,
    target: number,
    selector: number,
    argument: number,
  ): Promise<number> {
    if (!target || !selector) {
      await this.destroy(self);
      return 0;
    }
    const state = this.get(self);
    if (state.invocation) throw new Error("Invocation operation is already initialized.");
    state.invocation = {
      target: this.host.retain(target),
      selector: this.host.selector(selector),
      argument: this.host.retain(argument),
    };
    return self;
  }
  /** Takes an NSInvocation with its target, selector and arguments already set. */
  async initializePrepared(self: number, invocation: number): Promise<number> {
    if (!invocation) {
      await this.destroy(self);
      return 0;
    }
    await this.host.send(invocation, "retainArguments");
    this.get(self).invocation = {
      target: this.host.retain(invocation),
      selector: "invoke",
      argument: 0,
      prepared: true,
    };
    return self;
  }
  private async invokePrepared(state: Operation, invocation: number): Promise<void> {
    await this.host.send(invocation, "invoke");
    const boxed = await this.host.invocationResult(invocation);
    state.voidResult = boxed === undefined;
    if (boxed) state.result = this.host.retain(boxed);
  }
  async invoke(self: number): Promise<void> {
    const state = this.get(self),
      invocation = state.invocation;
    if (!invocation) throw new Error("Uninitialized invocation operation.");
    if (invocation.prepared) return this.invokePrepared(state, invocation.target);
    const type = this.host.returnType(invocation.target, invocation.selector);
    if (type !== "v" && type !== "@" && type !== "#")
      throw new Error("Unsupported invocation operation result type: " + type);
    const result = await this.host.send(invocation.target, invocation.selector, [
      invocation.argument,
    ]);
    state.voidResult = type === "v";
    if (!state.voidResult) state.result = this.host.retain(pointer(result));
  }
  async changed(self: number): Promise<void> {
    const state = this.states.get(self);
    if (state && state.state !== "finished" && (await this.host.send(self, "isFinished")))
      await this.finish(self, state);
  }
  async destroy(self: number): Promise<void> {
    const state = this.states.get(self);
    this.states.delete(self);
    if (state) {
      for (const dependency of state.dependencies) await this.host.release(dependency);
      if (state.invocation) {
        await this.host.release(state.invocation.target);
        await this.host.release(state.invocation.argument);
      }
      await this.host.release(state.result);
      await this.host.release(state.name);
      for (const block of [...state.blocks, state.completion])
        if (block) await this.host.blocks.release(block);
    }
    this.host.destroy(self);
  }
}
