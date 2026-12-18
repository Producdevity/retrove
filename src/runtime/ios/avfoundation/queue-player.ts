import { Argument } from "../objc/host";
import { AvClass } from "./constants";
import type { AvHost } from "./host";
import { initialize } from "./player";
import type { AvRegistry } from "./state";

async function itemsOf(host: AvHost, array: number): Promise<number[]> {
  if (!array) return [];
  const count = Number(await host.send(array, "count"));
  const items: number[] = [];
  for (let index = 0; index < count; index++)
    items.push(Number(await host.send(array, "objectAtIndex:", [index])));
  return items;
}

/** AVQueuePlayer: an AVPlayer that plays its items one after another. */
export function installQueuePlayers(host: AvHost, registry: AvRegistry): void {
  host.hostClass(AvClass.QueuePlayer, AvClass.Player);
  const create = async (self: number, array: number): Promise<number> =>
    initialize(host, registry, self, true, await itemsOf(host, array));
  host.method(AvClass.QueuePlayer, true, "queuePlayerWithItems:", async (klass, args) =>
    host.autorelease(await create(host.alloc(klass), args(Argument.First))),
  );
  host.method(AvClass.QueuePlayer, false, "initWithItems:", (self, args) =>
    create(self, args(Argument.First)),
  );
  const method = (
    selector: string,
    run: (self: number, args: (index: number) => number) => unknown,
  ) =>
    host.method(AvClass.QueuePlayer, false, selector, async (self, args) => {
      const result = await run(self, args);
      return typeof result === "number" ? result : undefined;
    });
  method("items", (self) => host.array(registry.player(self).queue));
  method("advanceToNextItem", (self) => registry.player(self).advance());
  method("canInsertItem:afterItem:", (self, args) =>
    Number(canInsert(registry.player(self).queue, args(Argument.First), args(Argument.Second))),
  );
  method("insertItem:afterItem:", async (self, args) => {
    const control = registry.player(self);
    const [item, after] = [args(Argument.First), args(Argument.Second)];
    if (!canInsert(control.queue, item, after)) return 0;
    const at = after ? control.queue.indexOf(after) + 1 : control.queue.length;
    await control.setQueue([...control.queue.slice(0, at), item, ...control.queue.slice(at)]);
    return 1;
  });
  method("removeItem:", async (self, args) => {
    const control = registry.player(self);
    const item = args(Argument.First);
    if (control.current === item) await control.advance();
    else if (control.queue.includes(item))
      await control.setQueue(control.queue.filter((entry) => entry !== item));
  });
  method("removeAllItems", async (self) => {
    await registry.player(self).setQueue([]);
  });
}

/** An item can join a queue once, and only after an item the queue holds. */
function canInsert(queue: readonly number[], item: number, after: number): boolean {
  return item !== 0 && !queue.includes(item) && (after === 0 || queue.includes(after));
}
