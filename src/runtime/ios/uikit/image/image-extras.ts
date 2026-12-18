import { WORD_BYTES, floatBits, floatFromBits } from "../../abi/scalars";
import { BLENDS } from "../../../graphics/core-graphics/context-drawing";
import { structureMethod } from "../host";
import type { ImageCaps } from "./caps";
import { UIImageClass, type ImageRecord, type ImagesHost } from "./image-types";
import { installAnimatedImages } from "./animated-images";
import type { ImageStore } from "./image-store";

const CLASS = UIImageClass.Image;
const Argument = { First: 0, Second: 1, Third: 2, Fourth: 3, Fifth: 4 } as const;
const INSET_WORDS = 4;
const POINT_WORDS = 2;
const NO_INSETS = [0, 0, 0, 0] as const;
const RESIZING_TILE = 0;

const insets = (args: (index: number) => number, from = 0): [number, number, number, number] => {
  const [top = 0, left = 0, bottom = 0, right = 0] = Array.from({ length: INSET_WORDS }, (_, i) =>
    floatFromBits(args(from + i)),
  );
  return [top, left, bottom, right];
};

export async function releaseImageExtras(host: ImagesHost, record: ImageRecord): Promise<void> {
  for (const pointer of [...(record.frames ?? []), record.identifier ?? 0])
    if (pointer) await host.releaseFromHost(pointer);
}

/** UIImage variants that share their pixels: rendering mode, cap insets, alignment, frames. */
export function installImageExtras(host: ImagesHost, store: ImageStore): void {
  const derive = (self: number, change: Partial<ImageRecord>): number => {
    const record = store.images.get(self);
    if (!record) return 0;
    const pointer = host.alloc(host.read(self));
    store.images.set(pointer, { ...record, frames: undefined, identifier: undefined, ...change });
    if (record.pointer) store.coreGraphics()?.retain(record.pointer);
    for (const frame of change.frames ?? []) host.retain(frame);
    return host.autorelease(pointer);
  };
  const resizable = (self: number, [top, left, bottom, right]: readonly number[], mode: number) =>
    derive(self, {
      caps: { left: left ?? 0, top: top ?? 0, right: right ?? 0, bottom: bottom ?? 0 },
      resizingMode: mode,
    });
  host.method(CLASS, false, "imageWithRenderingMode:", (self, args) =>
    derive(self, { renderingMode: args(Argument.First) }),
  );
  host.method(CLASS, false, "renderingMode", (self) => store.images.get(self)?.renderingMode ?? 0);
  host.method(CLASS, false, "resizableImageWithCapInsets:", (self, args) =>
    resizable(self, insets(args), RESIZING_TILE),
  );
  host.method(CLASS, false, "resizableImageWithCapInsets:resizingMode:", (self, args) =>
    resizable(self, insets(args), args(INSET_WORDS)),
  );
  host.method(CLASS, false, "resizingMode", (self) => store.images.get(self)?.resizingMode ?? 0);
  host.method(CLASS, false, "imageWithAlignmentRectInsets:", (self, args) =>
    derive(self, { alignment: insets(args) }),
  );
  const write = (destination: number, values: readonly number[]) =>
    values.forEach((value, index) =>
      host.write(destination + index * WORD_BYTES, floatBits(value)),
    );
  host.method(
    CLASS,
    false,
    "capInsets",
    structureMethod((self, _args, destination) => {
      const caps: Partial<ImageCaps> = store.images.get(self)?.caps ?? {};
      write(destination, [caps.top ?? 0, caps.left ?? 0, caps.bottom ?? 0, caps.right ?? 0]);
    }),
  );
  host.method(
    CLASS,
    false,
    "alignmentRectInsets",
    structureMethod((self, _args, destination) =>
      write(destination, store.images.get(self)?.alignment ?? NO_INSETS),
    ),
  );
  installIdentifier(host, store);
  installBlendDrawing(host, store);
  installAnimatedImages(host, store, derive);
}

function installIdentifier(host: ImagesHost, store: ImageStore): void {
  host.method(
    CLASS,
    false,
    "accessibilityIdentifier",
    (self) => store.images.get(self)?.identifier ?? 0,
  );
  host.method(CLASS, false, "setAccessibilityIdentifier:", async (self, args) => {
    const record = store.images.get(self);
    if (!record) return;
    const old = record.identifier,
      next = args(Argument.First);
    record.identifier = next ? host.retain(next) : undefined;
    if (old) await host.releaseFromHost(old);
  });
}

function installBlendDrawing(host: ImagesHost, store: ImageStore): void {
  const draw = (self: number, rect: readonly number[], mode: number, alpha: number) => {
    const record = store.images.get(self);
    if (!record) return;
    const [x = 0, y = 0, width = record.width, height = record.height] = rect;
    store.coreGraphics()?.drawCurrent((canvas) => {
      canvas.save();
      try {
        canvas.globalAlpha *= Math.min(1, Math.max(0, alpha));
        canvas.globalCompositeOperation = BLENDS[mode] ?? "source-over";
        store.draw(record, canvas, x, y, width, height);
      } finally {
        canvas.restore();
      }
    });
  };
  const floats = (args: (index: number) => number, count: number) =>
    Array.from({ length: count }, (_, index) => floatFromBits(args(index)));
  host.method(CLASS, false, "drawAtPoint:blendMode:alpha:", (self, args) =>
    draw(
      self,
      floats(args, POINT_WORDS),
      args(Argument.Third),
      floatFromBits(args(Argument.Fourth)),
    ),
  );
  host.method(CLASS, false, "drawInRect:blendMode:alpha:", (self, args) =>
    draw(self, floats(args, INSET_WORDS), args(INSET_WORDS), floatFromBits(args(INSET_WORDS + 1))),
  );
}
