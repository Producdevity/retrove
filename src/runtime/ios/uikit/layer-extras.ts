import { floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import { IDENTITY3D } from "../../graphics/core-graphics/transform3d";
import { structureMethod, type UIKitHost } from "./host";

const CLASS = "CALayer";
export const FILTER_LINEAR = "linear";
const SHADOW_DROP = -3;
const SHADOW_OFFSET = [0, SHADOW_DROP] as const;
const UNIT_RECT = [0, 0, 1, 1] as const;
/** CAEdgeAntialiasingMask: left, right, bottom and top edges. */
const ALL_EDGES = 0b1111;

/** Layer values the app can set and read back that nothing draws from yet. */
export interface LayerExtras {
  readonly numbers: Map<string, readonly number[]>;
  readonly texts: Map<string, string>;
  /** Retained Objective-C objects. */
  readonly objects: Map<string, number>;
  /** Retained Quartz objects. */
  readonly graphics: Map<string, number>;
  /** Objects the layer does not own, such as its delegate. */
  readonly weak: Map<string, number>;
}
export interface ExtrasState {
  extras?: LayerExtras | undefined;
  backingView?: number | undefined;
  needsDisplay?: boolean | undefined;
}
interface ExtrasHost extends Pick<
  UIKitHost,
  "method" | "structure" | "write" | "text" | "string" | "retain" | "release"
> {
  view(pointer: number): ExtrasState;
  retainGraphics(pointer: number): void;
  releaseGraphics(pointer: number): Promise<void>;
}

/** Stored properties of a layer class; a getter is also the key the value is kept under. */
export interface StoredProperties {
  /** Floats: one returns in r0, more through a structure. */
  numbers?: readonly (readonly [getter: string, setter: string, initial: readonly number[]])[];
  flags?: readonly (readonly [getter: string, setter: string, key: string, initial: boolean])[];
  texts?: readonly (readonly [getter: string, setter: string, initial: string])[];
  objects?: readonly (readonly [getter: string, setter: string])[];
  /** Setting any of these draws the layer again. */
  redraws?: boolean;
}
const LAYER_PROPERTIES: StoredProperties = {
  numbers: [
    ["anchorPointZ", "setAnchorPointZ:", [0]],
    ["rasterizationScale", "setRasterizationScale:", [1]],
    ["minificationFilterBias", "setMinificationFilterBias:", [0]],
    ["shadowOffset", "setShadowOffset:", SHADOW_OFFSET],
    ["contentsRect", "setContentsRect:", UNIT_RECT],
    ["contentsCenter", "setContentsCenter:", UNIT_RECT],
    ["sublayerTransform", "setSublayerTransform:", IDENTITY3D],
  ],
  flags: [
    ["isDoubleSided", "setDoubleSided:", "doubleSided", true],
    ["isGeometryFlipped", "setGeometryFlipped:", "geometryFlipped", false],
    ["shouldRasterize", "setShouldRasterize:", "shouldRasterize", false],
    ["allowsEdgeAntialiasing", "setAllowsEdgeAntialiasing:", "allowsEdgeAntialiasing", false],
    ["allowsGroupOpacity", "setAllowsGroupOpacity:", "allowsGroupOpacity", true],
    ["drawsAsynchronously", "setDrawsAsynchronously:", "drawsAsynchronously", false],
  ],
  texts: [
    ["name", "setName:", ""],
    ["minificationFilter", "setMinificationFilter:", FILTER_LINEAR],
    ["magnificationFilter", "setMagnificationFilter:", FILTER_LINEAR],
  ],
  objects: [
    ["style", "setStyle:"],
    ["actions", "setActions:"],
    ["filters", "setFilters:"],
    ["backgroundFilters", "setBackgroundFilters:"],
    ["compositingFilter", "setCompositingFilter:"],
    ["mask", "setMask:"],
  ],
};

export function layerExtras(state: ExtrasState): LayerExtras {
  return (state.extras ??= {
    numbers: new Map(),
    texts: new Map(),
    objects: new Map(),
    graphics: new Map(),
    weak: new Map(),
  });
}

/** Lets go of everything a layer kept, when the layer is deallocated. */
export async function releaseLayerExtras(
  extras: LayerExtras | undefined,
  release: (pointer: number) => Promise<void>,
  releaseGraphics: (pointer: number) => Promise<void>,
): Promise<void> {
  if (!extras) return;
  for (const pointer of extras.objects.values()) if (pointer) await release(pointer);
  for (const pointer of extras.graphics.values()) if (pointer) await releaseGraphics(pointer);
}

type Extras = (self: number) => LayerExtras;

export function installStoredProperties(
  host: ExtrasHost,
  className: string,
  properties: StoredProperties,
): void {
  const extras: Extras = (self) => layerExtras(host.view(self));
  const changed = (self: number): void => {
    if (properties.redraws) host.view(self).needsDisplay = true;
  };
  installNumbers(host, className, extras, properties.numbers ?? [], changed);
  installFlags(host, className, extras, properties.flags ?? [], changed);
  for (const [getter, setter, initial] of properties.texts ?? []) {
    host.method(className, false, getter, (self) => {
      const text = extras(self).texts.get(getter) ?? initial;
      return text ? host.string(text) : 0;
    });
    host.method(className, false, setter, (self, args) => {
      if (args(0)) extras(self).texts.set(getter, host.text(args(0)));
      else extras(self).texts.delete(getter);
      changed(self);
    });
  }
  for (const [getter, setter] of properties.objects ?? []) {
    host.method(className, false, getter, (self) => extras(self).objects.get(getter) ?? 0);
    host.method(className, false, setter, async (self, args) => {
      const { objects } = extras(self),
        previous = objects.get(getter) ?? 0;
      objects.set(getter, args(0) ? host.retain(args(0)) : 0);
      changed(self);
      if (previous) await host.release(previous);
    });
  }
}

function installNumbers(
  host: ExtrasHost,
  className: string,
  extras: Extras,
  specs: NonNullable<StoredProperties["numbers"]>,
  changed: (self: number) => void,
): void {
  const read = (self: number, key: string, initial: readonly number[]) =>
    extras(self).numbers.get(key) ?? initial;
  for (const [getter, setter, initial] of specs) {
    if (initial.length === 1)
      host.method(className, false, getter, (self) =>
        floatBits(read(self, getter, initial)[0] ?? 0),
      );
    else
      host.structure(
        className,
        false,
        getter,
        structureMethod((self, _, out) =>
          read(self, getter, initial).forEach((value, index) =>
            host.write(out + index * WORD_BYTES, floatBits(value)),
          ),
        ),
      );
    host.method(className, false, setter, (self, args) => {
      const values = initial.map((_, index) => floatFromBits(args(index)));
      if (!values.every(Number.isFinite)) throw new Error(`Invalid ${className} ${getter}.`);
      extras(self).numbers.set(getter, values);
      changed(self);
    });
  }
}

function installFlags(
  host: ExtrasHost,
  className: string,
  extras: Extras,
  specs: NonNullable<StoredProperties["flags"]>,
  changed: (self: number) => void,
): void {
  for (const [getter, setter, key, initial] of specs) {
    host.method(className, false, getter, (self) =>
      Number((extras(self).numbers.get(key)?.[0] ?? Number(initial)) === 1),
    );
    host.method(className, false, setter, (self, args) => {
      extras(self).numbers.set(key, [Number(Boolean(args(0)))]);
      changed(self);
    });
  }
}

export function installLayerExtras(host: ExtrasHost): void {
  installStoredProperties(host, CLASS, LAYER_PROPERTIES);
  const extras: Extras = (self) => layerExtras(host.view(self));
  host.method(
    CLASS,
    false,
    "edgeAntialiasingMask",
    (self) => extras(self).numbers.get("edgeAntialiasingMask")?.[0] ?? ALL_EDGES,
  );
  host.method(CLASS, false, "setEdgeAntialiasingMask:", (self, args) => {
    extras(self).numbers.set("edgeAntialiasingMask", [args(0) & ALL_EDGES]);
  });
  host.method(
    CLASS,
    false,
    "delegate",
    (self) => extras(self).weak.get("delegate") ?? host.view(self).backingView ?? 0,
  );
  host.method(CLASS, false, "setDelegate:", (self, args) => {
    extras(self).weak.set("delegate", args(0));
  });
  host.method(CLASS, false, "shadowPath", (self) => extras(self).graphics.get("shadowPath") ?? 0);
  host.method(CLASS, false, "setShadowPath:", async (self, args) => {
    const { graphics } = extras(self),
      previous = graphics.get("shadowPath") ?? 0;
    if (args(0)) host.retainGraphics(args(0));
    graphics.set("shadowPath", args(0));
    if (previous) await host.releaseGraphics(previous);
  });
}
