import type { LoadResult } from "../host/install-responses";
import type { FoundationContext } from "../host/types";
import type { Transfers } from "../url-protocol/transfers";
import { Configurations } from "./configuration";
import { SessionClass } from "./constants";
import { Sessions } from "./session";
import { installSessionObjects } from "./session-bindings";
import { installTaskFactories } from "./task-factories";
import { installTasks } from "./task-bindings";

export function installUrlSessions(
  ctx: FoundationContext,
  load: (request: number) => Promise<LoadResult>,
  mainQueue: () => number,
  protocols: Transfers,
): void {
  ctx.hostClass(SessionClass.Session, "NSObject");
  ctx.hostClass(SessionClass.Configuration, "NSObject");
  const configurations = new Configurations(ctx);
  configurations.install();
  const sessions = new Sessions(ctx, load, protocols);
  installTasks(ctx, sessions);
  installTaskFactories(ctx, sessions);
  installSessionObjects(ctx, sessions, configurations, mainQueue);
}
