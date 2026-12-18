import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import type { UiContext } from "../touch/context";
import { classPointer } from "../touch/context";
import { installContainerCoding } from "./containers";
import { StoryboardClass } from "./names";
import { installSegues } from "./segue";
import { Storyboards } from "./storyboards";
import { installTemplateClasses } from "./template";

const CONTROLLER = "UIViewController";

/** UIStoryboard, its segues and the controller API that performs them. */
export function installStoryboards(ctx: UiContext): Storyboards {
  const storyboards = new Storyboards(ctx);
  ctx.services.storyboards.set(storyboards);
  installSegues(ctx);
  installTemplateClasses(ctx, storyboards.templates, (template, sender) =>
    storyboards.trigger(template, sender),
  );
  installStoryboardClass(ctx, storyboards);
  installControllerSegues(ctx, storyboards);
  installContainerCoding(ctx);
  return storyboards;
}

function installStoryboardClass(ctx: UiContext, storyboards: Storyboards): void {
  const { method, hostClass } = ctx;
  const CLASS = StoryboardClass.Storyboard;
  hostClass(CLASS, "NSObject");
  method(CLASS, true, "storyboardWithName:bundle:", async (_, args) => {
    const name = ctx.text(args(Argument.First));
    const index = await ctx.nibs().storyboard(name, args(Argument.Second));
    if (!index)
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        `Could not find a storyboard named '${name}' in bundle NSBundle <${ctx.ipa.bundlePath}> (loaded)`,
      );
    const storyboard = ctx.alloc(classPointer(ctx.names, CLASS));
    storyboards.register(storyboard, index);
    return ctx.autorelease(storyboard);
  });
  method(CLASS, false, "instantiateInitialViewController", (self) =>
    storyboards.instantiateInitial(self),
  );
  method(CLASS, false, "instantiateViewControllerWithIdentifier:", (self, args) =>
    storyboards.instantiate(self, ctx.text(args(Argument.First))),
  );
  method(CLASS, false, "dealloc", (self) => {
    storyboards.unregister(self);
    return ctx.deallocObject(self);
  });
}

function installControllerSegues(ctx: UiContext, storyboards: Storyboards): void {
  const { method } = ctx;
  method(CONTROLLER, false, "performSegueWithIdentifier:sender:", async (self, args) => {
    const template = await storyboards.template(self, ctx.text(args(Argument.First)));
    await storyboards.perform(self, template, args(Argument.Second));
  });
}
