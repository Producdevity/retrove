import { faceFont } from "../uikit/fonts";
import type { CoreGraphics } from "../../graphics/core-graphics/coregraphics";
import { HARDWARE_OUTPUT, RouteKey } from "../../audio/units/session-model";
import type { SessionObjects } from "../../audio/units/session-model";
import type { DemandedFrameworks } from "../frameworks/install";
import { isKind } from "./core";
import { coreTextHost } from "./core-text-host";
import { imageIoHost } from "./image-io-host";
import type { GuestFunctions } from "./runtime-functions";
import type { ImageLoader } from "./image-loader";
import type { LoopSource } from "../foundation/loop-sources";
import type { Runtime } from "./objc";
import { attachments } from "./late-bindings";
import { pointerResult } from "./runtime-types";

const NO_THREAD = 0;
export interface RuntimeExports {
  readonly funcs: GuestFunctions;
  readonly resolveData: (name: string) => number | null;
  /** Frameworks outside the main bundle, to install before the app is linked. */
  readonly demanded: DemandedFrameworks;
  readonly install: ImageLoader["install"];
  readonly start: ImageLoader["start"];
}
function closeRuntime({ graphics, frameworks, runLoop, services, application }: Runtime): void {
  graphics.pacing.close();
  application.awake.close();
  application.lifecycle.close();
  runLoop.accelerometer.close();
  services.movies.close();
  runLoop.audioPlayers.close();
  frameworks.input.close();
}
/** What the host page and the other guest runtimes call on the Objective-C runtime. */
export function runtimeApi(runtime: Runtime, exports: RuntimeExports) {
  const { core, graphics, frameworks, runLoop, services } = runtime;
  const { registry, ownership, strings, messenger, late } = core;
  const { input, foundation: objects } = frameworks;
  const send = async (receiver: number, selector: string, args?: number[]) =>
    pointerResult(await messenger.send(receiver, selector, args));
  return {
    ...exports,
    coverage: registry.coverage,
    loopPlace: runtime.loopPlace,
    addLoopSource: (source: LoopSource) => objects.loopSources.add(source),
    ...{ hostClasses: registry.hostClasses, stringText: strings.text },
    imageIo: imageIoHost(runtime),
    coreText: coreTextHost(runtime),
    installedFonts: input.fonts.installed,
    drainPools: ownership.poolsDrain,
    graphicsAPI: graphics.contexts.graphicsAPI,
    graphicsContext: graphics.contexts.currentContext,
    isKindOf: (object: number, name: string) => isKind(core, object, name),
    attachCoreGraphics: (cg: CoreGraphics) => {
      ownership.coreGraphics = cg;
      input.fonts.coreText = (pointer) => {
        const font = cg.coreText?.tables.fonts.get(pointer);
        return font && faceFont(font.face, font.size);
      };
    },
    currentThreadId: () => core.guest.threads?.funcs._pthread_self() ?? NO_THREAD,
    ...attachments(late.bindings),
    blockClasses: core.root.blockClasses,
    retainObject: ownership.retain,
    releaseObject: ownership.releaseFromHost,
    pumpMainQueue: () => runLoop.mainQueue.drainDispatch(),
    pumpAlerts: input.pumpAlerts,
    audioPlayerSnapshot: () => runLoop.audioPlayers.snapshot(),
    audioReasonDictionary(key: string, value: number): number {
      return ownership.autorelease(
        objects.dictionary(registry.names.get("NSDictionary") ?? 0, [
          [strings.string(key), objects.number(value)],
        ]),
      );
    },
    audioSessionObjects: {
      string: (text) => strings.makeString(text),
      emptyArray: () => input.array([]),
      route: () => {
        const output = objects.dictionary(registry.names.get("NSDictionary") ?? 0, [
          [strings.string(RouteKey.Type), strings.string(HARDWARE_OUTPUT)],
        ]);
        return objects.dictionary(registry.names.get("NSDictionary") ?? 0, [
          [strings.string(RouteKey.Inputs), ownership.autorelease(input.array([]))],
          [
            strings.string(RouteKey.Outputs),
            ownership.autorelease(input.array([ownership.autorelease(output)])),
          ],
        ]);
      },
    } satisfies SessionObjects,
    async audioSessionNotification(notification: string, key: string, value: number) {
      const info = this.audioReasonDictionary(key, value);
      const center = await send(registry.names.get("NSNotificationCenter") ?? 0, "defaultCenter");
      await messenger.send(center, "postNotificationName:object:userInfo:", [
        strings.string(notification),
        services.audioSession(),
        info,
      ]);
    },
    async fileURLPath(url: number) {
      return (await messenger.send(url, "isFileURL"))
        ? strings.text(await send(url, "path"))
        : null;
    },
    close: () => closeRuntime(runtime),
    inputSnapshot: () => input.snapshot(),
    get lastSelector() {
      return messenger.lastSelector(ownership.threadId());
    },
  };
}
export type ObjcRuntime = ReturnType<typeof runtimeApi>;
