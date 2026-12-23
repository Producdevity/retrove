import type { ObjcCore } from "../objc/core";
import type { ServiceHost } from "../services/host";
import { ControllerBindings, type SnapshotBytes } from "./bindings";
import { BrowserPads } from "./browser-pads";
import { Controllers } from "./controllers";
import { ControllerObjects } from "./objects";
import { snapshotFunctions } from "./snapshot-data";

function snapshotBytes({ data, ownership }: ObjcCore): SnapshotBytes {
  return {
    contents: data.contents,
    data: (bytes) => ownership.autorelease(data.archivedData(bytes)),
  };
}
/** The GameController framework over the browser's Gamepad API. */
export function installGameController(core: ObjcCore, host: ServiceHost): void {
  const { options, late } = core;
  const page = options.mediaHost?.ownerDocument.defaultView ?? globalThis.window;
  const objects = new ControllerObjects(host),
    pads = new BrowserPads(page, options.mediaHost?.ownerDocument ?? globalThis.document),
    controllers = new Controllers(host, objects, pads, options.diagnostic, () =>
      late.bindings.awake?.controllerUsed(),
    );
  new ControllerBindings(host, objects, controllers, snapshotBytes(core)).install();
  late.bindings.controllers = controllers;
}
export const gameControllerFunctions = (core: ObjcCore) =>
  snapshotFunctions({
    bytes: core.memory.bytes,
    writeBytes: core.memory.writeBytes,
    ...snapshotBytes(core),
  });
