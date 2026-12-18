import { classPointer, type TouchContext } from "./touch/context";

/** One entry of a notification's userInfo: a key and an object that stays alive until the pool drains. */
export type UserInfoEntry = readonly [key: string, value: number];

/** Posts `name` to the default notification center, with the userInfo entries when given. */
export async function postNotification(
  ctx: Pick<TouchContext, "names" | "send" | "string" | "collections">,
  name: string,
  object: number,
  entries: readonly UserInfoEntry[] = [],
): Promise<void> {
  const center = Number(
    await ctx.send(classPointer(ctx.names, "NSNotificationCenter"), "defaultCenter"),
  );
  if (!entries.length) {
    await ctx.send(center, "postNotificationName:object:", [ctx.string(name), object]);
    return;
  }
  const info = Number(
    await ctx.send(classPointer(ctx.names, "NSDictionary"), "dictionaryWithObjects:forKeys:", [
      ctx.collections.array(entries.map(([, value]) => value)),
      ctx.collections.array(entries.map(([key]) => ctx.string(key))),
    ]),
  );
  await ctx.send(center, "postNotificationName:object:userInfo:", [ctx.string(name), object, info]);
}
