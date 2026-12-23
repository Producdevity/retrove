import { floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import type { ServiceHost } from "../services/host";
import { structureMethod, type UIKitHost } from "../uikit/host";

const VOLUME = "MPVolumeView";
const ARTWORK = "MPMediaItemArtwork";
const Word = { X: 0, Y: 1, Width: 2, Height: 3, SliderX: 4, SliderWidth: 6, Value: 8 } as const;
const THUMB = 31;
type Rectangle = readonly [number, number, number, number];

/** Where MPVolumeView would place its parts, and the area of an artwork's picture. */
export function installMediaGeometry(
  host: ServiceHost & Pick<UIKitHost, "structure">,
  imageSize: (image: number) => Promise<readonly number[]>,
): void {
  const rectangle = (
    className: string,
    selector: string,
    values: (self: number, args: GuestArguments) => Rectangle | Promise<Rectangle>,
  ) =>
    host.structure(
      className,
      false,
      selector,
      structureMethod(async (self, args, destination) => {
        const words = await values(self, args);
        words.forEach((value, index) =>
          host.write(destination + index * WORD_BYTES, floatBits(value)),
        );
      }),
    );
  const float = (args: GuestArguments, index: number) => floatFromBits(args(index));
  rectangle(VOLUME, "volumeSliderRectForBounds:", (_self, args) => [
    float(args, Word.X),
    float(args, Word.Y),
    float(args, Word.Width),
    float(args, Word.Height),
  ]);
  // The route button only shows while there is another route.
  rectangle(VOLUME, "routeButtonRectForBounds:", (_self, args) => [
    float(args, Word.X) + float(args, Word.Width),
    float(args, Word.Y),
    0,
    0,
  ]);
  rectangle(VOLUME, "volumeThumbRectForBounds:volumeSliderRect:value:", (_self, args) => [
    float(args, Word.SliderX) +
      Math.max(0, float(args, Word.SliderWidth) - THUMB) * float(args, Word.Value),
    float(args, Word.Y) + (float(args, Word.Height) - THUMB) / (1 + 1),
    THUMB,
    THUMB,
  ]);
  const picture = async (self: number): Promise<Rectangle> => {
    const image = Number(await host.send(self, "imageWithSize:", [0, 0])),
      [width = 0, height = 0] = image ? await imageSize(image) : [];
    return [0, 0, width, height];
  };
  for (const selector of ["bounds", "imageCropRect"]) rectangle(ARTWORK, selector, picture);
}
