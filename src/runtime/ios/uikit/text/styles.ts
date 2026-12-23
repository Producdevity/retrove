import { WORD_BYTES, floatBits, floatFromBits } from "../../abi/scalars";
import { Argument, type HostMethod } from "../../objc/host";
import { setterName } from "../../objc/instance-values";
import { structureMethod, type UIKitHost } from "../host";
import type { Attachment, ParagraphLayout, TabStop } from "./layout";
import { installTabStops } from "./tab-stop-property";

export const PARAGRAPH_STYLE = "NSParagraphStyle";
export const MUTABLE_PARAGRAPH_STYLE = "NSMutableParagraphStyle";
export const SHADOW = "NSShadow";
export const DRAWING_CONTEXT = "NSStringDrawingContext";
const NATURAL_ALIGNMENT = 4;
const NATURAL_DIRECTION = 0xffffffff;
const DEFAULT_SCALE = 1;
const RECT_WORDS = 4;

export const ParagraphProperty = {
  alignment: NATURAL_ALIGNMENT,
  lineBreakMode: 0,
  baseWritingDirection: NATURAL_DIRECTION,
  lineSpacing: floatBits(0),
  paragraphSpacing: floatBits(0),
  paragraphSpacingBefore: floatBits(0),
  firstLineHeadIndent: floatBits(0),
  headIndent: floatBits(0),
  tailIndent: floatBits(0),
  minimumLineHeight: floatBits(0),
  maximumLineHeight: floatBits(0),
  lineHeightMultiple: floatBits(0),
  hyphenationFactor: floatBits(0),
  defaultTabInterval: floatBits(0),
} as const;
const PARAGRAPH_DEFAULTS = new Map<string, number>(Object.entries(ParagraphProperty));

/** A paragraph style's values, as the layout code reads them. */
export interface ParagraphValues {
  alignment: number;
  lineBreakMode: number;
  lineSpacing: number;
  minimumLineHeight: number;
  maximumLineHeight: number;
  layout: ParagraphLayout;
}
export interface ShadowValues {
  offset: [number, number];
  blur: number;
  color: number;
}
export interface TextStyles {
  paragraph(pointer: number): ParagraphValues | undefined;
  shadow(pointer: number): ShadowValues | undefined;
  context(pointer: number): { minimumScaleFactor: number; actual: number } | undefined;
  setActualScale(pointer: number, value: number): void;
  readonly parts: TextParts;
}
/** What the parts for TextKit and documents add once an app uses them. */
export interface TextParts {
  /** The stops in an NSArray of NSTextTab objects. */
  tabs?: (array: number) => readonly TabStop[];
  /** Asks an NSTextAttachment for its size and image. */
  attachment?: (pointer: number, index: number) => Promise<Attachment>;
  /** Told when edits to an NSTextStorage have been processed. */
  edited?: (storage: number) => Promise<void>;
  /** Reads and writes documents, by selector. */
  documents?: ReadonlyMap<string, HostMethod>;
}

export interface TextStylesHost extends UIKitHost {
  /** A class by its name, loading the framework that has it, or 0. */
  loadClass(name: string): number | Promise<number>;
}

function installParagraphStyles(
  host: TextStylesHost,
  parts: TextParts,
): (pointer: number) => ParagraphValues | undefined {
  host.hostClass(PARAGRAPH_STYLE, "NSObject");
  host.hostClass(MUTABLE_PARAGRAPH_STYLE, PARAGRAPH_STYLE);
  const styles = new Map<number, Map<string, number>>();
  const value = (self: number, name: string) =>
    styles.get(self)?.get(name) ?? PARAGRAPH_DEFAULTS.get(name) ?? 0;
  const store = (self: number): Map<string, number> => {
    let values = styles.get(self);
    if (!values) styles.set(self, (values = new Map<string, number>()));
    return values;
  };
  const tabStops = installTabStops(host, PARAGRAPH_STYLE, MUTABLE_PARAGRAPH_STYLE);
  const make = (className: string, from?: number): number => {
    const pointer = host.alloc(host.hostClass(className, "NSObject"));
    if (from) {
      styles.set(pointer, new Map<string, number>(styles.get(from) ?? []));
      tabStops.copy(from, pointer);
    }
    return host.autorelease(pointer);
  };
  for (const name of PARAGRAPH_DEFAULTS.keys()) {
    host.method(PARAGRAPH_STYLE, false, name, (self) => value(self, name));
    host.method(MUTABLE_PARAGRAPH_STYLE, false, setterName(name), (self, args) => {
      store(self).set(name, args(Argument.First));
    });
  }
  host.method(PARAGRAPH_STYLE, true, "defaultParagraphStyle", () => make(PARAGRAPH_STYLE));
  host.method(
    PARAGRAPH_STYLE,
    true,
    "defaultWritingDirectionForLanguage:",
    () => NATURAL_DIRECTION,
  );
  for (const name of ["copy", "copyWithZone:"])
    host.method(PARAGRAPH_STYLE, false, name, (self) => host.retain(make(PARAGRAPH_STYLE, self)));
  for (const name of ["mutableCopy", "mutableCopyWithZone:"])
    host.method(PARAGRAPH_STYLE, false, name, (self) =>
      host.retain(make(MUTABLE_PARAGRAPH_STYLE, self)),
    );
  host.method(PARAGRAPH_STYLE, false, "dealloc", async (self) => {
    styles.delete(self);
    await tabStops.drop(self);
    host.destroy(self);
  });
  const points = (pointer: number, name: keyof typeof ParagraphProperty) =>
    floatFromBits(value(pointer, name));
  return (pointer) => {
    if (!pointer) return undefined;
    const stops = tabStops.get(pointer);
    return {
      alignment: value(pointer, "alignment"),
      lineBreakMode: value(pointer, "lineBreakMode"),
      lineSpacing: points(pointer, "lineSpacing"),
      minimumLineHeight: points(pointer, "minimumLineHeight"),
      maximumLineHeight: points(pointer, "maximumLineHeight"),
      layout: {
        firstIndent: points(pointer, "firstLineHeadIndent"),
        headIndent: points(pointer, "headIndent"),
        tailIndent: points(pointer, "tailIndent"),
        heightMultiple: points(pointer, "lineHeightMultiple"),
        before: points(pointer, "paragraphSpacingBefore"),
        after: points(pointer, "paragraphSpacing"),
        tabs: stops ? parts.tabs?.(stops) : undefined,
        tabInterval: points(pointer, "defaultTabInterval"),
      },
    };
  };
}

function installShadows(host: UIKitHost): (pointer: number) => ShadowValues | undefined {
  host.hostClass(SHADOW, "NSObject");
  const shadows = new Map<number, ShadowValues>();
  const get = (self: number): ShadowValues => {
    let value = shadows.get(self);
    if (!value) shadows.set(self, (value = { offset: [0, 0], blur: 0, color: 0 }));
    return value;
  };
  host.method(SHADOW, false, "init", (self) => {
    get(self);
    return self;
  });
  host.structure(
    SHADOW,
    false,
    "shadowOffset",
    structureMethod((self, _args, destination) =>
      get(self).offset.forEach((value, index) =>
        host.write(destination + index * WORD_BYTES, floatBits(value)),
      ),
    ),
  );
  host.method(SHADOW, false, "setShadowOffset:", (self, args) => {
    get(self).offset = [floatFromBits(args(0)), floatFromBits(args(1))];
  });
  host.method(SHADOW, false, "shadowBlurRadius", (self) => floatBits(get(self).blur));
  host.method(SHADOW, false, "setShadowBlurRadius:", (self, args) => {
    get(self).blur = floatFromBits(args(Argument.First));
  });
  host.method(SHADOW, false, "shadowColor", (self) => get(self).color);
  host.method(SHADOW, false, "setShadowColor:", async (self, args) => {
    const value = get(self),
      old = value.color;
    value.color = args(Argument.First) ? host.retain(args(Argument.First)) : 0;
    await host.release(old);
  });
  for (const name of ["copy", "copyWithZone:"])
    host.method(SHADOW, false, name, (self) => {
      const pointer = host.alloc(host.hostClass(SHADOW, "NSObject")),
        source = get(self);
      shadows.set(pointer, { ...source, color: source.color ? host.retain(source.color) : 0 });
      return pointer;
    });
  host.method(SHADOW, false, "dealloc", async (self) => {
    const value = shadows.get(self);
    shadows.delete(self);
    if (value) await host.release(value.color);
    host.destroy(self);
  });
  return (pointer) => shadows.get(pointer);
}

function installDrawingContexts(host: UIKitHost) {
  host.hostClass(DRAWING_CONTEXT, "NSObject");
  const contexts = new Map<number, { minimumScaleFactor: number; actual: number }>();
  const get = (self: number) => {
    let value = contexts.get(self);
    if (!value) contexts.set(self, (value = { minimumScaleFactor: 0, actual: DEFAULT_SCALE }));
    return value;
  };
  host.method(DRAWING_CONTEXT, false, "init", (self) => {
    get(self);
    return self;
  });
  host.method(DRAWING_CONTEXT, false, "minimumScaleFactor", (self) =>
    floatBits(get(self).minimumScaleFactor),
  );
  host.method(DRAWING_CONTEXT, false, "setMinimumScaleFactor:", (self, args) => {
    get(self).minimumScaleFactor = floatFromBits(args(Argument.First));
  });
  host.method(DRAWING_CONTEXT, false, "actualScaleFactor", (self) => floatBits(get(self).actual));
  host.method(DRAWING_CONTEXT, false, "minimumTrackingAdjustment", () => floatBits(0));
  host.method(DRAWING_CONTEXT, false, "setMinimumTrackingAdjustment:", () => undefined);
  host.method(DRAWING_CONTEXT, false, "actualTrackingAdjustment", () => floatBits(0));
  host.structure(
    DRAWING_CONTEXT,
    false,
    "totalBounds",
    structureMethod((_self, _args, destination) => {
      for (let word = 0; word < RECT_WORDS; word++) host.write(destination + word * WORD_BYTES, 0);
    }),
  );
  host.method(DRAWING_CONTEXT, false, "dealloc", (self) => {
    contexts.delete(self);
    host.destroy(self);
  });
  return {
    context: (pointer: number) => contexts.get(pointer),
    setActualScale: (pointer: number, value: number) => {
      get(pointer).actual = value;
    },
  };
}

/** NSParagraphStyle, NSShadow and NSStringDrawingContext, with readers for text layout. */
export function installTextStyles(host: TextStylesHost): TextStyles {
  const parts: TextParts = {};
  return {
    parts,
    paragraph: installParagraphStyles(host, parts),
    shadow: installShadows(host),
    ...installDrawingContexts(host),
  };
}
