import { Argument } from "../../objc/host";
import { SUPPORTED_REQUEST_PROTOCOLS } from "../host/constants";
import type { LoadResult } from "../host/install-responses";
import type { FoundationContext } from "../host/types";
import { pointer } from "../operations/host";
import { declineChallenge, responds } from "../url-protocol/authentication";
import { Collection } from "../url-protocol/collection";
import type { Transfers } from "../url-protocol/transfers";
import { ChallengeDisposition, NSURL_ERROR, SessionClass } from "./constants";
import type { HostBlocks } from "./host-block";
import type { Task } from "./types";

const REDIRECT = "URLSession:task:willPerformHTTPRedirection:newRequest:completionHandler:";
const TASK_CHALLENGE = "URLSession:task:didReceiveChallenge:completionHandler:";
const BODY_STREAM = "URLSession:task:needNewBodyStream:";
const SESSION_CHALLENGE = "URLSession:didReceiveChallenge:completionHandler:";
const USE_CREDENTIAL = "useCredential:forAuthenticationChallenge:";
/** The challenge sender's answers, by the disposition the delegate chose. */
const ANSWERS: Readonly<Record<number, string>> = {
  [ChallengeDisposition.PerformDefaultHandling]:
    "performDefaultHandlingForAuthenticationChallenge:",
  [ChallengeDisposition.Cancel]: "cancelAuthenticationChallenge:",
  [ChallengeDisposition.RejectProtectionSpace]: "rejectProtectionSpaceAndContinueWithChallenge:",
};

/** Moves a task's request through the protocol classes of its session, or the transport. */
export class TaskTransfers {
  private readonly running = new Map<Task, Collection>();
  constructor(
    private readonly ctx: FoundationContext,
    private readonly blocks: HostBlocks,
    private readonly transfers: Transfers,
    private readonly load: (request: number) => Promise<LoadResult>,
  ) {}

  async begin(task: Task, finished: (result: LoadResult) => void): Promise<void> {
    if (task.resume) return finished(this.failed(task, NSURL_ERROR.CannotDecodeRawData, undefined));
    const collection = new Collection(
      this.ctx,
      this.transfers,
      {
        finished: (result) => {
          this.running.delete(task);
          for (const value of [result.data, result.response, result.error])
            if (value) task.owned.push(this.ctx.retain(value));
          finished(result);
        },
        redirect: (request, response, proceed) => this.redirect(task, request, response, proceed),
        challenge: (challenge, cancelled) => this.challenge(task, challenge, cancelled),
      },
      (request) => this.transport(task, request),
      await this.classes(task),
    );
    this.running.set(task, collection);
    const start = async (request: number): Promise<void> => {
      try {
        await collection.start(request);
      } finally {
        await this.ctx.release(request);
      }
    };
    const { delegate, pointer: session } = task.session;
    if (!task.streamed || !(await responds(this.ctx, delegate, BODY_STREAM)))
      return start(await this.withBody(task));
    const block = this.blocks.create(async (args) => {
      if (this.running.get(task) === collection)
        await start(await this.withStream(task, args(1)));
    });
    task.blocks.push(block);
    await this.ctx.send(delegate, BODY_STREAM, [session, task.pointer, block]);
  }
  /** The task's request with a stream for its body, owned. */
  private async withStream(task: Task, stream: number): Promise<number> {
    const request = pointer(await this.ctx.send(task.current, "mutableCopy"));
    await this.ctx.send(request, "setHTTPBodyStream:", [stream]);
    return request;
  }
  async stop(task: Task): Promise<void> {
    const collection = this.running.get(task);
    this.running.delete(task);
    await collection?.stop();
  }
  failed(task: Task, code: number, url: number | undefined): LoadResult {
    const error = this.ctx.h.offlineError(code, url);
    task.owned.push(error);
    return { error };
  }
  private async transport(task: Task, request: number): Promise<LoadResult> {
    const url = this.ctx.state.requests.get(request);
    const target = url === undefined ? undefined : this.ctx.state.urls.get(url);
    if (!target || !SUPPORTED_REQUEST_PROTOCOLS.includes(target.protocol))
      return this.failed(task, NSURL_ERROR.UnsupportedURL, url);
    if (task.kind === SessionClass.Upload) return this.failed(task, NSURL_ERROR.Offline, url);
    return this.load(request);
  }
  /** The shared session uses registered classes; other sessions only those they configure. */
  private async classes(task: Task): Promise<readonly number[] | undefined> {
    const { session } = task;
    if (session.shared) return undefined;
    if (session.background || !session.configuration) return [];
    const list = pointer(await this.ctx.send(session.configuration, "protocolClasses"));
    if (!list) return [];
    const count = Number(await this.ctx.send(list, "count"));
    const classes: number[] = [];
    for (let index = 0; index < count; index++)
      classes.push(pointer(await this.ctx.send(list, "objectAtIndex:", [index])));
    return classes;
  }
  /** The task's request, owned; an upload's payload becomes its body. */
  private async withBody(task: Task): Promise<number> {
    const { ctx } = this;
    if (!task.body) return ctx.retain(task.current);
    const request = pointer(await ctx.send(task.current, "mutableCopy"));
    const body = ctx.isKind(task.body, "NSURL")
      ? await ctx.send(ctx.h.classPointer("NSData"), "dataWithContentsOfURL:", [task.body])
      : task.body;
    await ctx.send(request, "setHTTPBody:", [pointer(body)]);
    return request;
  }
  private async redirect(
    task: Task,
    request: number,
    response: number,
    proceed: (request: number) => void,
  ): Promise<void> {
    const follow = async (next: number): Promise<void> => {
      if (next) {
        const old = task.current;
        task.current = this.ctx.retain(next);
        await this.ctx.release(old);
      }
      proceed(next);
    };
    const { session } = task;
    if (task.handler || !(await responds(this.ctx, session.delegate, REDIRECT)))
      return follow(request);
    const block = this.blocks.create((args) => follow(args(1)));
    task.blocks.push(block);
    await this.ctx.send(session.delegate, REDIRECT, [
      session.pointer,
      task.pointer,
      response,
      request,
      block,
    ]);
  }
  private async challenge(task: Task, challenge: number, cancelled: boolean): Promise<void> {
    if (cancelled) return;
    const { ctx } = this;
    const { delegate, pointer: session } = task.session;
    const byTask = await responds(ctx, delegate, TASK_CHALLENGE);
    if (!byTask && !(await responds(ctx, delegate, SESSION_CHALLENGE)))
      return declineChallenge(ctx, challenge);
    const block = this.blocks.create((args) =>
      this.answer(challenge, args(1), args(Argument.Third)),
    );
    task.blocks.push(block);
    task.owned.push(ctx.retain(challenge));
    if (byTask) await ctx.send(delegate, TASK_CHALLENGE, [session, task.pointer, challenge, block]);
    else await ctx.send(delegate, SESSION_CHALLENGE, [session, challenge, block]);
  }
  private async answer(challenge: number, disposition: number, credential: number): Promise<void> {
    const { ctx } = this;
    const sender = pointer(await ctx.send(challenge, "sender"));
    if (!sender) return;
    if (disposition === ChallengeDisposition.UseCredential && credential) {
      await ctx.send(sender, USE_CREDENTIAL, [credential, challenge]);
      return;
    }
    const selector = ANSWERS[disposition];
    if (selector && (await responds(ctx, sender, selector)))
      await ctx.send(sender, selector, [challenge]);
    else await declineChallenge(ctx, challenge);
  }
}
