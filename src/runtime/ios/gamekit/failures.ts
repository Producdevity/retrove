import type { ServiceHost } from "../services/host";
import type { GameCenterReply } from "./offline";

/**
 * A method that takes a completion block: its selector, the block's argument position and how
 * many nil values come before the error.
 */
export type CompletionMethod = readonly [selector: string, block: number, leading: number];

/** Installs methods whose completion block reports that no player is signed in. */
export function installFailures(
  host: ServiceHost,
  reply: GameCenterReply,
  className: string,
  classMethod: boolean,
  methods: readonly CompletionMethod[],
): void {
  for (const [selector, block, leading] of methods)
    host.method(className, classMethod, selector, (_self, args) =>
      reply(args(block), new Array<number>(leading).fill(0)),
    );
}

/** Installs getters that answer nil, zero or NO, the value of an object nothing ever fills in. */
export function installEmpty(
  host: ServiceHost,
  className: string,
  classMethod: boolean,
  selectors: readonly string[],
): void {
  for (const selector of selectors) host.method(className, classMethod, selector, () => 0);
}
