import { doubleBits, doubleFromBits, floatFromBits } from "../../abi/scalars";
import { objectResult } from "../host";
import type { ImageCaps } from "./caps";
import type { ImageRecord, ImagesHost } from "./image-types";
import type { ImageStore } from "./image-store";

const CLASS = "UIImage";
const INSET_WORDS = 4;
const Inset = { Top: 0, Left: 1, Bottom: 2, Right: 3 } as const;
const WITH_MODE_EXTRA = 1;
/** Argument words before the double duration, after the name and the insets. */
const Resizable = { Insets: 1, Duration: INSET_WORDS + 1 } as const;
const WithMode = { Mode: INSET_WORDS + 1, Duration: INSET_WORDS + 1 + WITH_MODE_EXTRA } as const;
const SECOND_WORD = 1;
type Derive = (self: number, change: Partial<ImageRecord>) => number;

const capsAt = (args: (index: number) => number): ImageCaps => {
  const value = (index: number) => floatFromBits(args(Resizable.Insets + index));
  return {
    top: value(Inset.Top),
    left: value(Inset.Left),
    bottom: value(Inset.Bottom),
    right: value(Inset.Right),
  };
};

/** UIImage animated factories: the frames are kept and the first one stands for the image. */
export function installAnimatedImages(host: ImagesHost, store: ImageStore, derive: Derive): void {
  const animated = (frames: readonly number[], duration: number, change: Partial<ImageRecord>) => {
    const [first] = frames;
    return first ? derive(first, { frames, duration, ...change }) : 0;
  };
  const named = async (base: string): Promise<number[]> => {
    const frames: number[] = [];
    for (let index = 0; ; index++) {
      const image = await store.load(`${base}${index}`, true);
      if (!image) return frames;
      frames.push(image);
    }
  };
  const double = (args: (index: number) => number, at: number) =>
    doubleFromBits(args(at), args(at + SECOND_WORD));
  host.method(CLASS, true, "animatedImageWithImages:duration:", (_cls, args) =>
    animated(host.elements(args(0)), double(args, 1), {}),
  );
  host.method(CLASS, true, "animatedImageNamed:duration:", async (_cls, args) =>
    animated(await named(host.text(args(0))), double(args, 1), {}),
  );
  host.method(CLASS, true, "animatedResizableImageNamed:capInsets:duration:", async (_cls, args) =>
    animated(await named(host.text(args(0))), double(args, Resizable.Duration), {
      caps: capsAt(args),
    }),
  );
  host.method(
    CLASS,
    true,
    "animatedResizableImageNamed:capInsets:resizingMode:duration:",
    async (_cls, args) =>
      animated(await named(host.text(args(0))), double(args, WithMode.Duration), {
        caps: capsAt(args),
        resizingMode: args(WithMode.Mode),
      }),
  );
  host.method(CLASS, false, "duration", (self) =>
    doubleBits(store.images.get(self)?.duration ?? 0),
  );
  host.method(CLASS, false, "images", async (self) => {
    const frames = store.images.get(self)?.frames;
    if (!frames?.length) return 0;
    const array = objectResult(
      await host.send(host.hostClass("NSMutableArray", "NSObject"), "array"),
    );
    for (const frame of frames) await host.send(array, "addObject:", [frame]);
    return array;
  });
}
