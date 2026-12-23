import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import type { Configurations } from "./configuration";
import { SessionClass } from "./constants";
import type { Sessions } from "./session";
import { swapHeld } from "../../objc/swap-held";

const SESSION = SessionClass.Session;
const FIRST = Argument.First;

export function installSessionObjects(
  ctx: FoundationContext,
  sessions: Sessions,
  configurations: Configurations,
  mainQueue: () => number,
): void {
  const { method } = ctx;
  const make = async (
    cls: number,
    configuration: number,
    delegate: number,
    queue: number,
    shared = false,
  ): Promise<number> => {
    const source = configuration || (await defaultConfiguration(ctx));
    const copy = await configurations.copy(source);
    const background = !!configurations.identifier(copy);
    return sessions.create(cls, { configuration: copy, delegate, queue, shared, background });
  };
  let shared = 0;
  method(
    SESSION,
    true,
    "sharedSession",
    async (cls) => (shared ||= await make(cls, 0, 0, 0, true)),
  );
  method(SESSION, true, "sessionWithConfiguration:", async (cls, args) =>
    ctx.autorelease(await make(cls, args(FIRST), 0, 0)),
  );
  method(SESSION, true, "sessionWithConfiguration:delegate:delegateQueue:", async (cls, args) =>
    ctx.autorelease(await make(cls, args(FIRST), args(Argument.Second), args(Argument.Third))),
  );
  method(SESSION, false, "delegate", (self) => sessions.record(self).delegate);
  method(SESSION, false, "delegateQueue", (self) => sessions.record(self).queue || mainQueue());
  method(SESSION, false, "configuration", async (self) =>
    ctx.autorelease(await configurations.copy(sessions.record(self).configuration)),
  );
  method(SESSION, false, "sessionDescription", (self) => sessions.record(self).description);
  method(SESSION, false, "setSessionDescription:", async (self, args) => {
    const session = sessions.record(self);
    const copied = args(FIRST) ? await ctx.send(args(FIRST), "copy") : 0;
    await swapHeld(session, "description", typeof copied === "number" ? copied : 0, ctx.release);
  });
  installLifecycle(ctx, sessions);
}

async function defaultConfiguration(ctx: FoundationContext): Promise<number> {
  const cls = ctx.h.classPointer(SessionClass.Configuration);
  const value = await ctx.send(cls, "defaultSessionConfiguration");
  return typeof value === "number" ? value : 0;
}

function installLifecycle(ctx: FoundationContext, sessions: Sessions): void {
  const { method } = ctx;
  const answer = async (block: number, args: () => number[] = () => []): Promise<void> => {
    if (block) await sessions.later(block, args);
  };
  method(SESSION, false, "finishTasksAndInvalidate", (self) => sessions.invalidate(self, false));
  method(SESSION, false, "invalidateAndCancel", (self) => sessions.invalidate(self, true));
  method(SESSION, false, "flushWithCompletionHandler:", (_, args) => answer(args(FIRST)));
  method(SESSION, false, "resetWithCompletionHandler:", (self, args) => {
    for (const task of [...sessions.record(self).tasks.values()]) sessions.flow.cancel(task);
    return answer(args(FIRST));
  });
  method(SESSION, false, "getTasksWithCompletionHandler:", (self, args) => {
    const kinds = [SessionClass.Data, SessionClass.Upload, SessionClass.Download];
    const { tasks } = sessions.record(self);
    const ofKind = (kind: string) => [...tasks.values()].filter((task) => task.kind === kind);
    return answer(args(FIRST), () =>
      kinds.map((kind) => ctx.array(ofKind(kind).map((task) => task.pointer))),
    );
  });
  method(SESSION, false, "dealloc", (self) => sessions.destroy(self));
}
