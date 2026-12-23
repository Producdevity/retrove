import { ExceptionName, GuestRaise } from "../exceptions";
import { BLOCK_INVOKE_OFFSET } from "../host/constants";
import type { LoadResult } from "../host/install-responses";
import type { FoundationContext } from "../host/types";
import type { Transfers } from "../url-protocol/transfers";
import { TRANSFER_SIZE_UNKNOWN, TaskState, type TaskKind } from "./constants";
import { HostBlocks, requireDispatch } from "./host-block";
import { TaskFlow } from "./task-flow";
import { TaskTransfers } from "./transfer";
import type { SessionRecord, Task } from "./types";

const DELEGATE_INVALID = "URLSession:didBecomeInvalidWithError:";
const invalidated = (): GuestRaise =>
  new GuestRaise(
    ExceptionName.Generic,
    "*** -[NSURLSession]: Task created in a session that has been invalidated",
  );
export interface SessionSetup {
  readonly configuration: number;
  readonly delegate: number;
  readonly queue: number;
  readonly shared: boolean;
  readonly background: boolean;
}
export interface TaskRequest {
  readonly kind: TaskKind;
  readonly request: number;
  readonly handler: number;
  readonly body: number;
  readonly expectedSend: bigint;
  /** The task resumes a download from data the app supplied. */
  readonly resume?: boolean;
  /** The delegate supplies the body as a stream. */
  readonly streamed?: boolean;
}

/** NSURLSession objects and the tasks they own. */
export class Sessions {
  readonly records = new Map<number, SessionRecord>();
  readonly tasks = new Map<number, Task>();
  readonly flow: TaskFlow;
  constructor(
    private readonly ctx: FoundationContext,
    load: (request: number) => Promise<LoadResult>,
    protocols: Transfers,
  ) {
    const blocks = new HostBlocks(ctx);
    const transfers = new TaskTransfers(ctx, blocks, protocols, load);
    this.flow = new TaskFlow(ctx, blocks, transfers, (task) => this.finished(task));
  }

  record(self: number): SessionRecord {
    const found = this.records.get(self);
    if (!found) throw new Error("Unknown NSURLSession");
    return found;
  }
  create(cls: number, setup: SessionSetup): number {
    const { ctx } = this;
    const pointer = ctx.alloc(cls);
    const { configuration, delegate, queue } = setup;
    this.records.set(pointer, {
      pointer,
      configuration,
      delegate: delegate ? ctx.retain(delegate) : 0,
      queue: queue ? ctx.retain(queue) : 0,
      shared: setup.shared,
      background: setup.background,
      description: 0,
      nextId: 1,
      invalidation: "none",
      invalidated: false,
      tasks: new Map(),
    });
    return pointer;
  }
  async makeTask(self: number, request: TaskRequest): Promise<number> {
    const { ctx } = this;
    const session = this.record(self);
    if (session.invalidated || session.invalidation !== "none") throw invalidated();
    const handler = request.handler ? await requireDispatch(ctx).copy(request.handler) : 0;
    const pointer = ctx.alloc(ctx.h.classPointer(request.kind));
    const task: Task = {
      pointer,
      id: session.nextId++,
      kind: request.kind,
      session,
      original: request.request ? ctx.retain(request.request) : 0,
      current: request.request ? ctx.retain(request.request) : 0,
      resume: !!request.resume,
      streamed: !!request.streamed,
      handler,
      body: request.body ? ctx.retain(request.body) : 0,
      state: TaskState.Suspended,
      started: false,
      finishing: false,
      loaded: undefined,
      response: 0,
      data: 0,
      error: 0,
      description: 0,
      received: 0n,
      sent: 0n,
      expectedReceive: TRANSFER_SIZE_UNKNOWN,
      expectedSend: request.expectedSend,
      blocks: [],
      owned: [],
      cancelled: false,
    };
    this.tasks.set(pointer, task);
    session.tasks.set(task.id, task);
    ctx.retain(pointer);
    return ctx.autorelease(pointer);
  }
  task(self: number): Task {
    const found = this.tasks.get(self);
    if (!found) throw new Error("Unknown NSURLSessionTask");
    return found;
  }
  resume(task: Task): void {
    if (task.state !== TaskState.Suspended) return;
    task.state = TaskState.Running;
    this.flow.schedule(task);
  }
  suspend(task: Task): void {
    if (task.state === TaskState.Running) task.state = TaskState.Suspended;
  }
  private async finished(task: Task): Promise<void> {
    const { session } = task;
    session.tasks.delete(task.id);
    await this.ctx.release(task.pointer);
    await this.checkInvalidation(session);
  }
  async checkInvalidation(session: SessionRecord): Promise<void> {
    if (session.invalidation === "none" || session.invalidated || session.tasks.size) return;
    session.invalidated = true;
    this.ctx.state.mainRequests.push(async () => {
      await this.ctx.send(session.delegate, DELEGATE_INVALID, [session.pointer, 0], true);
      if (session.delegate) await this.ctx.release(session.delegate);
    });
  }
  async invalidate(self: number, cancel: boolean): Promise<void> {
    const session = this.record(self);
    if (session.shared || session.invalidation !== "none") return;
    session.invalidation = cancel ? "cancel" : "finish";
    if (cancel) for (const task of [...session.tasks.values()]) this.flow.cancel(task);
    await this.checkInvalidation(session);
  }
  /** Runs a completion block for the session on the next main loop turn, which makes its arguments. */
  async later(block: number, args: () => number[]): Promise<void> {
    const { ctx } = this;
    const copy = await requireDispatch(ctx).copy(block);
    ctx.state.mainRequests.push(async () => {
      await ctx.callBlock(ctx.read(copy + BLOCK_INVOKE_OFFSET), [copy, ...args()]);
      await requireDispatch(ctx).release(copy);
    });
  }
  async destroy(self: number): Promise<void> {
    const session = this.records.get(self);
    this.records.delete(self);
    if (session) {
      if (!session.invalidated && session.delegate) await this.ctx.release(session.delegate);
      if (session.queue) await this.ctx.release(session.queue);
      if (session.configuration) await this.ctx.release(session.configuration);
      if (session.description) await this.ctx.release(session.description);
    }
    this.ctx.destroy(self);
  }
}
