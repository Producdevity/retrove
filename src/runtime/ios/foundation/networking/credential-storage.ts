import { Argument } from "../../objc/host";
import type { FoundationContext } from "../host/types";
import type { ProtectionSpace, ValueObjects } from "./credentials";

const STORAGE = "NSURLCredentialStorage";
interface Stored {
  /** The retained space the credentials were first stored for. */
  readonly space: number;
  readonly byUser: Map<string, number>;
  selected: number;
}

/** Credentials live for the session, keyed by the protection space's contents. */
export function installCredentialStorage(
  ctx: FoundationContext,
  spaces: ValueObjects<ProtectionSpace>,
): void {
  const { method, h } = ctx;
  ctx.hostClass(STORAGE, "NSObject");
  const stored = new Map<string, Stored>();
  const key = (space: number): string => JSON.stringify(spaces.get(space));
  const find = (space: number): Stored | undefined => (space ? stored.get(key(space)) : undefined);
  const userOf = async (credential: number): Promise<string> => {
    const user = await ctx.send(credential, "user");
    return typeof user === "number" && user ? ctx.text(user) : "";
  };
  const add = async (space: number, credential: number): Promise<Stored> => {
    let entry = find(space);
    if (!entry) {
      entry = { space: ctx.retain(space), byUser: new Map(), selected: 0 };
      stored.set(key(space), entry);
    }
    const user = await userOf(credential),
      previous = entry.byUser.get(user) ?? 0;
    entry.byUser.set(user, ctx.retain(credential));
    if (entry.selected === previous) entry.selected = credential;
    await ctx.release(previous);
    return entry;
  };
  const remove = async (space: number, credential: number): Promise<void> => {
    const entry = find(space);
    if (!entry || !credential) return;
    const user = await userOf(credential);
    if (entry.byUser.get(user) !== credential) return;
    entry.byUser.delete(user);
    if (entry.selected === credential) entry.selected = 0;
    if (!entry.byUser.size) {
      stored.delete(key(space));
      await ctx.release(entry.space);
    }
    await ctx.release(credential);
  };
  const byUser = (entry: Stored): number =>
    ctx.autorelease(
      h.dictionary(
        h.classPointer("NSDictionary"),
        [...entry.byUser].map(([user, credential]) => [ctx.string(user), credential]),
      ),
    );
  method(STORAGE, true, "sharedCredentialStorage", h.singleton(STORAGE));
  method(
    STORAGE,
    false,
    "defaultCredentialForProtectionSpace:",
    (_, args) => find(args(Argument.First))?.selected ?? 0,
  );
  method(STORAGE, false, "credentialsForProtectionSpace:", (_, args) => {
    const entry = find(args(Argument.First));
    return entry ? byUser(entry) : 0;
  });
  method(STORAGE, false, "allCredentials", () =>
    ctx.autorelease(
      h.dictionary(
        h.classPointer("NSDictionary"),
        [...stored.values()].map((entry) => [entry.space, byUser(entry)]),
      ),
    ),
  );
  for (const selector of [
    "setDefaultCredential:forProtectionSpace:",
    "setCredential:forProtectionSpace:",
  ])
    method(STORAGE, false, selector, async (_, args) => {
      const [credential, space] = [args(Argument.First), args(Argument.Second)];
      if (credential) (await add(space, credential)).selected = credential;
      else await remove(space, find(space)?.selected ?? 0);
    });
  for (const suffix of ["", "options:"])
    method(STORAGE, false, `removeCredential:forProtectionSpace:${suffix}`, (_, args) =>
      remove(args(Argument.Second), args(Argument.First)),
    );
}
