import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import { objectResult } from "../host";
import type { UiContext } from "../touch/context";
import { classPointer } from "../touch/context";
import { StoryboardClass, YES } from "./names";

const NIL = 0;
const NO_COMPLETION = 0;

interface SegueState {
  identifier: number;
  source: number;
  destination: number;
  handler: number;
}

const UNAVAILABLE: ReadonlyMap<string, string> = new Map([
  [
    StoryboardClass.Replace,
    "Replace segues need a UISplitViewController, which only an iPad provides.",
  ],
  [
    StoryboardClass.Popover,
    "-[UIPopoverController initWithContentViewController:] called when not running under UIUserInterfaceIdiomPad.",
  ],
  [
    StoryboardClass.Unwind,
    "Unwind segues are not supported: the runtime cannot find an unwind destination.",
  ],
]);

/** UIStoryboardSegue and the segue classes a compiled storyboard names. */
export function installSegues(ctx: UiContext): void {
  const { method, hostClass, send, retain, releaseFromHost } = ctx;
  const states = new Map<number, SegueState>();
  const state = (self: number): SegueState => {
    let found = states.get(self);
    if (!found)
      states.set(self, (found = { identifier: NIL, source: NIL, destination: NIL, handler: NIL }));
    return found;
  };
  hostClass(StoryboardClass.Segue, "NSObject");
  hostClass(StoryboardClass.HandlerSegue, StoryboardClass.Segue);
  for (const name of [
    StoryboardClass.Push,
    StoryboardClass.Modal,
    StoryboardClass.Show,
    StoryboardClass.ShowDetail,
    StoryboardClass.Replace,
    StoryboardClass.Popover,
    StoryboardClass.Unwind,
  ])
    hostClass(name, StoryboardClass.Segue);

  const SEGUE = StoryboardClass.Segue;
  method(SEGUE, false, "initWithIdentifier:source:destination:", async (self, args) => {
    const current = state(self);
    const identifier = args(Argument.First);
    const copied = identifier ? objectResult(await send(identifier, "copy")) : NIL;
    const previous = [current.identifier, current.source, current.destination];
    current.identifier = copied;
    current.source = retain(args(Argument.Second));
    current.destination = retain(args(Argument.Third));
    for (const old of previous) if (old) await releaseFromHost(old);
    return self;
  });
  method(SEGUE, false, "identifier", (self) => state(self).identifier);
  method(SEGUE, false, "sourceViewController", (self) => state(self).source);
  method(SEGUE, false, "destinationViewController", (self) => state(self).destination);
  method(SEGUE, false, "perform", () => undefined);
  method(SEGUE, false, "dealloc", async (self) => {
    const current = states.get(self);
    states.delete(self);
    if (current)
      for (const held of [current.identifier, current.source, current.destination, current.handler])
        if (held) await releaseFromHost(held);
    return ctx.deallocObject(self);
  });
  method(SEGUE, true, "segueWithIdentifier:source:destination:performHandler:", async (_, args) => {
    const segue = ctx.alloc(classPointer(ctx.names, StoryboardClass.HandlerSegue));
    await send(segue, "initWithIdentifier:source:destination:", [
      args(Argument.First),
      args(Argument.Second),
      args(Argument.Third),
    ]);
    state(segue).handler = await ctx.copyBlock(args(Argument.Fourth));
    return ctx.autorelease(segue);
  });
  method(StoryboardClass.HandlerSegue, false, "perform", async (self) => {
    const { handler } = state(self);
    if (handler) await ctx.callBlock(handler, []);
  });
  installTransitions(ctx, state);
}

async function navigation(ctx: UiContext, source: number): Promise<number> {
  return objectResult(await ctx.send(source, "navigationController"));
}

function installTransitions(ctx: UiContext, state: (self: number) => SegueState): void {
  const { method, send } = ctx;
  const present = (source: number, destination: number) =>
    send(source, "presentViewController:animated:completion:", [destination, YES, NO_COMPLETION]);
  const push = async (source: number, destination: number) => {
    const controller = await navigation(ctx, source);
    if (!controller)
      throw new GuestRaise(
        ExceptionName.Generic,
        "Push segues can only be used when the source controller is managed by an instance of UINavigationController.",
      );
    await send(controller, "pushViewController:animated:", [destination, YES]);
  };
  method(StoryboardClass.Push, false, "perform", (self) =>
    push(state(self).source, state(self).destination),
  );
  for (const name of [StoryboardClass.Modal, StoryboardClass.ShowDetail])
    method(name, false, "perform", async (self) => {
      await present(state(self).source, state(self).destination);
    });
  method(StoryboardClass.Show, false, "perform", async (self) => {
    const { source, destination } = state(self);
    if (await navigation(ctx, source)) await push(source, destination);
    else await present(source, destination);
  });
  // An iPhone cannot make the popover controller, so the segue never has one.
  method(StoryboardClass.Popover, false, "popoverController", () => NIL);
  for (const [name, reason] of UNAVAILABLE)
    method(name, false, "perform", () => {
      throw new GuestRaise(ExceptionName.Generic, reason);
    });
}
