import type { FoundationContext } from "../host/types";

const DEFAULT_HANDLING = "continueWithoutCredentialForAuthenticationChallenge:";
const BOOL_MASK = 0xff;

export async function responds(
  ctx: FoundationContext,
  object: number,
  selector: string,
): Promise<boolean> {
  if (!object) return false;
  const answer = await ctx.send(object, "respondsToSelector:", [ctx.selector(selector)]);
  return (Number(answer) & BOOL_MASK) !== 0;
}
/** Answers a challenge nobody handles: the load goes on without a credential. */
export async function declineChallenge(ctx: FoundationContext, challenge: number): Promise<void> {
  const sender = await ctx.send(challenge, "sender");
  if (typeof sender === "number" && sender) await ctx.send(sender, DEFAULT_HANDLING, [challenge]);
}
