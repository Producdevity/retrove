import { floatBits } from "../../abi/scalars";
import { objectResult } from "../host";
import { classPointer, type UiContext } from "../touch/context";
import { StoryboardClass } from "./names";

const MAIN_STORYBOARD_KEY = "UIMainStoryboardFile";
const PHONE_SUFFIX = "~iphone";
const WINDOW = "UIWindow";

function storyboardName(info: UiContext["ipa"]["info"]): string | undefined {
  const name = info[MAIN_STORYBOARD_KEY + PHONE_SUFFIX] ?? info[MAIN_STORYBOARD_KEY];
  return typeof name === "string" && name ? name : undefined;
}

/**
 * UIApplicationMain with UIMainStoryboardFile: a key window shows the initial controller and the
 * delegate receives the window before it finishes launching.
 */
export async function launchMainStoryboard(ctx: UiContext, application: number): Promise<void> {
  const name = storyboardName(ctx.ipa.info);
  if (!name) return;
  const { send } = ctx;
  const storyboard = objectResult(
    await send(classPointer(ctx.names, StoryboardClass.Storyboard), "storyboardWithName:bundle:", [
      ctx.string(name),
      0,
    ]),
  );
  const controller = objectResult(await send(storyboard, "instantiateInitialViewController"));
  if (!controller) return;
  const window = ctx.retain(
    objectResult(
      await send(ctx.alloc(classPointer(ctx.names, WINDOW)), "initWithFrame:", [
        ...ctx.kit.bounds().map(floatBits),
      ]),
    ),
  );
  await send(window, "setRootViewController:", [controller]);
  await send(window, "makeKeyAndVisible");
  const delegate = objectResult(await send(application, "delegate"));
  if (delegate) await send(delegate, "setWindow:", [window], true);
}
