import { floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import { ExceptionName, GuestRaise } from "../foundation/exceptions";
import { Argument } from "../objc/host";
import type { HostMethod } from "../objc/host";
import { structureMethod } from "../uikit/host";
import { AvClass, Gravity } from "./constants";
import { videoRect } from "./gravity";
import type { Box } from "./gravity";
import type { AvHost } from "./host";
import { LayerControl } from "./layer-control";
import type { AvRegistry } from "./state";

const Bounds = { X: 0, Y: 1, Width: 2, Height: 3 } as const;
const GRAVITIES: readonly string[] = Object.values(Gravity);

/** The AVPlayerLayer methods that draw the player; the compositor places the element. */
export function installLayers(
  host: AvHost,
  registry: AvRegistry,
): (layer: number) => HTMLElement | undefined {
  host.hostClass(AvClass.Layer, AvClass.CoreLayer);
  const layers = new LayerControl(host, registry);
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.Layer, false, selector, implementation);
  host.method(AvClass.Layer, true, "playerLayerWithPlayer:", async (klass, args) => {
    const created = await host.send(host.alloc(klass), "init");
    if (typeof created !== "number") throw new Error("AVPlayerLayer initializer failed.");
    await layers.attach(created, args(Argument.First));
    return host.autorelease(created);
  });
  method("player", (self) => layers.state(self).player);
  method("setPlayer:", (self, args) => layers.attach(self, args(Argument.First)));
  method("videoGravity", (self) => host.constant(layers.state(self).gravity));
  method("setVideoGravity:", (self, args) => {
    const gravity = args(Argument.First) ? host.text(args(Argument.First)) : "";
    if (!GRAVITIES.includes(gravity))
      throw new GuestRaise(ExceptionName.InvalidArgument, `Invalid video gravity ${gravity}`);
    layers.state(self).gravity = gravity;
    layers.refresh(self);
  });
  method("isReadyForDisplay", (self) => Number(layers.state(self).ready));
  host.structure(
    AvClass.Layer,
    false,
    "videoRect",
    structureMethod(async (self, _args, destination) => {
      const size = layers.media(self)?.size;
      const words = await host.sendStructure(self, "bounds", [], Object.keys(Bounds).length);
      const at = (index: number) => floatFromBits(words[index] ?? 0);
      const bounds: Box = [at(Bounds.X), at(Bounds.Y), at(Bounds.Width), at(Bounds.Height)];
      const picture = [size?.width ?? 0, size?.height ?? 0] as const;
      videoRect(bounds, picture, layers.state(self).gravity).forEach((value, index) =>
        host.write(destination + index * WORD_BYTES, floatBits(value)),
      );
    }),
  );
  method("dealloc", async (self) => {
    await layers.remove(self);
    await host.deallocAs(AvClass.CoreLayer, self);
  });
  return (pointer) => {
    const media = layers.media(pointer);
    return media?.hidden || media?.pictureOff ? undefined : media?.node;
  };
}
