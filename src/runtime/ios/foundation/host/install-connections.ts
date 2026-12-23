import { endingBy, wallTime } from "../../threads/timed-wait";
import { doubleFromBigInt } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { RunLoopMode } from "../ports";
import { installURLConnections } from "../url-connection";
import { declineChallenge, responds } from "../url-protocol/authentication";
import { Collection } from "../url-protocol/collection";
import type { LoadEvent } from "../url-protocol/events";
import { HostBlocks } from "../url-session/host-block";
import type { Transfers } from "../url-protocol/transfers";
import {
  BLOCK_INVOKE_OFFSET,
  MILLISECONDS_PER_SECOND,
  SUPPORTED_REQUEST_PROTOCOLS,
  UrlError,
} from "./constants";
import type { installOperationService } from "./install-requests";
import { createLoader, type LoadResult } from "./install-responses";
import type { FoundationContext } from "./types";

const CONNECTION = "NSURLConnection";
const REDIRECT = "connection:willSendRequest:redirectResponse:";
const CHALLENGE = "connection:willSendRequestForAuthenticationChallenge:";
const OLD_CHALLENGE = "connection:didReceiveAuthenticationChallenge:";
const CANCELLED_CHALLENGE = "connection:didCancelAuthenticationChallenge:";
type Connections = ReturnType<typeof installURLConnections>;
type Operations = ReturnType<typeof installOperationService>;

export function installConnections(
  ctx: FoundationContext,
  operations: Operations,
  transfers: Transfers,
): Connections {
  const { method, state, send, retain, release } = ctx;
  const load = createLoader(ctx);
  const notify = async (delegate: number, selector: string, args: number[]): Promise<void> => {
    await send(delegate, selector, args, true);
  };
  const challenged = async (connection: number, delegate: number, event: LoadEvent) => {
    const [challenge = 0] = event.objects;
    const forward = (selector: string) => notify(delegate, selector, [connection, challenge]);
    if (event.kind === "challengeCancelled") return forward(CANCELLED_CHALLENGE);
    for (const selector of [CHALLENGE, OLD_CHALLENGE])
      if (await responds(ctx, delegate, selector)) return forward(selector);
    return declineChallenge(ctx, challenge);
  };
  const blocks = new HostBlocks(ctx, "NSURLConnection block");
  const connections = installURLConnections({
    later: (work) => void state.mainRequests.push(work),
    perform: async (queue, work) => {
      const block = blocks.create(async () => {
        blocks.free(block);
        await work();
      });
      await send(queue, "addOperationWithBlock:", [block]);
    },
    method,
    alloc: ctx.alloc,
    destroy: ctx.destroy,
    autorelease: ctx.autorelease,
    retain,
    release,
    text: ctx.text,
    supported: async (request) => {
      const requestUrl = state.requests.get(request);
      const target = requestUrl === undefined ? undefined : state.urls.get(requestUrl);
      if (!target) return false;
      return (
        SUPPORTED_REQUEST_PROTOCOLS.includes(target.protocol) ||
        (await transfers.handler(request)) !== 0
      );
    },
    currentLoop: () => ctx.getRunLoop(),
    open: (request, post) => transfers.open(request, post, load),
    notify,
    challenged,
    redirected: async (connection, delegate, request, response) => {
      if (!(await responds(ctx, delegate, REDIRECT))) return request;
      const next = await send(delegate, REDIRECT, [connection, request, response]);
      return typeof next === "number" ? next : 0;
    },
  });
  installAsynchronous(ctx, operations, transfers);
  installSynchronous(ctx, connections, transfers);
  return connections;
}

function installAsynchronous(
  ctx: FoundationContext,
  operations: Operations,
  transfers: Transfers,
): void {
  const { state, retain, release, threads } = ctx;
  const load = createLoader(ctx);
  const selector = "sendAsynchronousRequest:queue:completionHandler:";
  ctx.method(CONNECTION, true, selector, async (_, args) => {
    const [request, queue, handler] = [args(0), args(1), args(Argument.Third)];
    if (!handler) return;
    const dispatch = ctx.getDispatch();
    if (!dispatch) throw new Error("Dispatch services are unavailable");
    const block = await dispatch.copy(handler);
    const answer = ({ response = 0, data = 0, error = 0 }: LoadResult): void => {
      const blockArgs = [block, retain(response), error ? 0 : retain(data), retain(error)];
      const done = async () => {
        await dispatch.release(block);
        for (const pointer of blockArgs.slice(1)) await release(pointer);
      };
      const entry = ctx.read(block + BLOCK_INVOKE_OFFSET);
      if (queue === operations.main())
        state.mainRequests.push(async () => {
          try {
            await ctx.callBlock(entry, blockArgs);
          } finally {
            await done();
          }
        });
      else if (!threads?.spawnDetached(entry, blockArgs, done))
        throw new Error("NSOperationQueue worker allocation failed");
    };
    const challenge = (object: number, cancelled: boolean) =>
      cancelled ? Promise.resolve() : declineChallenge(ctx, object);
    await new Collection(ctx, transfers, { finished: answer, challenge }, load).start(request);
  });
}

function installSynchronous(
  ctx: FoundationContext,
  connections: Connections,
  transfers: Transfers,
): void {
  const { write } = ctx;
  const load = createLoader(ctx);
  const selector = "sendSynchronousRequest:returningResponse:error:";
  ctx.method(CONNECTION, true, selector, async (_, args) => {
    const [request, outResponse, outError] = [args(0), args(1), args(Argument.Third)];
    let result: LoadResult | undefined;
    const collection = new Collection(
      ctx,
      transfers,
      {
        finished: ({ response = 0, data = 0, error = 0 }) => {
          // Another thread's autorelease pool may drain before the caller reads these.
          for (const object of [response, data, error]) if (object) ctx.retain(object);
          result = { response, data, error };
        },
        challenge: (object, cancelled) =>
          cancelled ? Promise.resolve() : declineChallenge(ctx, object),
      },
      load,
    );
    const answer = ({ response = 0, data = 0, error = 0 }: LoadResult): number => {
      for (const object of [response, data, error]) if (object) ctx.autorelease(object);
      if (outResponse) write(outResponse, response);
      if (outError) write(outError, error);
      return error ? 0 : data;
    };
    const others = connections.known(),
      loop = ctx.getRunLoop();
    await collection.start(request);
    // A protocol that loads through a connection of its own needs that one served meanwhile.
    do await collection.drain();
    while (!result && (await connections.pump(loop, RunLoopMode.Default, others)));
    if (result) return answer(result);
    const seconds = await ctx.send(request, "timeoutInterval");
    const deadline =
      Date.now() +
      (typeof seconds === "bigint" ? doubleFromBigInt(seconds) : 0) * MILLISECONDS_PER_SECOND;
    const wait = () => {
      if (result) return answer(result);
      if (Date.now() < deadline) return undefined;
      ctx.state.mainRequests.push(() => collection.stop());
      const url = ctx.state.requests.get(request);
      return answer({ error: ctx.h.offlineError(UrlError.TimedOut, url) });
    };
    return { wait: endingBy(wait, wallTime(deadline)) };
  });
}
