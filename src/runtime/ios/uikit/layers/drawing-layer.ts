import type { CoreGraphics } from "../../../graphics/core-graphics/coregraphics";
import type { UIKitHost } from "../host";
import { installStoredProperties, layerExtras, type StoredProperties } from "../layer-extras";
import type { ViewData } from "../touch/view-data";

const PARENT = "CALayer";

export interface DrawingLayerHost extends Pick<
  UIKitHost,
  | "hostClass"
  | "method"
  | "structure"
  | "write"
  | "text"
  | "string"
  | "retain"
  | "release"
  | "send"
  | "alloc"
  | "autorelease"
  | "destroy"
> {
  classNamed(name: string): number;
  view(pointer: number): ViewData;
  retainGraphics(pointer: number): void;
  releaseGraphics(pointer: number): Promise<void>;
  graphics(): CoreGraphics | undefined;
}
export interface DrawingLayer {
  readonly className: string;
  readonly properties: StoredProperties;
  /** Retained Quartz object properties (colors and paths), as getter and setter. */
  readonly graphics?: readonly (readonly [getter: string, setter: string])[];
  /** Colors a new layer holds, by getter. */
  readonly colors?: readonly (readonly [getter: string, name: string])[];
  /** Sets up what a new layer holds beyond numbers and colors. */
  readonly initialize?: (self: number) => Promise<void> | void;
}

/** Registers a CALayer subclass whose properties are stored, and redraw the layer when set. */
export function installDrawingLayer(host: DrawingLayerHost, layer: DrawingLayer): void {
  const { className } = layer;
  host.hostClass(className, PARENT);
  installStoredProperties(host, className, { ...layer.properties, redraws: true });
  const extras = (self: number) => layerExtras(host.view(self));
  for (const [getter, setter] of layer.graphics ?? []) {
    host.method(className, false, getter, (self) => extras(self).graphics.get(getter) ?? 0);
    host.method(className, false, setter, async (self, args) => {
      const { graphics } = extras(self),
        previous = graphics.get(getter) ?? 0;
      if (args(0)) host.retainGraphics(args(0));
      graphics.set(getter, args(0));
      host.view(self).needsDisplay = true;
      if (previous) await host.releaseGraphics(previous);
    });
  }
  host.method(className, false, "init", async (self) => {
    const { numbers, graphics } = extras(self);
    for (const [getter, , initial] of layer.properties.numbers ?? [])
      if (initial.length === 1) numbers.set(getter, initial);
    for (const [getter, name] of layer.colors ?? []) {
      const color = await host.graphics()?.colors.constant(name);
      if (!color) continue;
      host.retainGraphics(color);
      graphics.set(getter, color);
    }
    await layer.initialize?.(self);
    host.view(self).needsDisplay = true;
    return self;
  });
}
