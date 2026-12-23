import { floatBits, floatFromBits, WORD_BYTES } from "../abi/scalars";
import type { GuestArguments } from "../objc/host";
import type { StructureRegistrar } from "../objc/registrars";
import type { ServiceHost } from "../services/host";
import { structureMethod } from "../uikit/host";

const VOLUME = "MPVolumeView";
const ARTWORK = "MPMediaItemArtwork";
const SIZE_WORDS = 2;
const RECT_WORDS = 4;
type Rect = readonly [x: number, y: number, width: number, height: number];

export interface GeometryHost extends ServiceHost {
  readonly structure: StructureRegistrar;
  sendStructure(
    self: number,
    selector: string,
    args: number[],
    words: number,
  ): Promise<readonly number[]>;
}
function rectArgument(args: GuestArguments, first: number): Rect {
  const at = (index: number) => floatFromBits(args(first + index));
  return [at(0), at(1), at(1 + 1), at(RECT_WORDS - 1)];
}

/** The rectangles of MPVolumeView and MPMediaItemArtwork. */
export function installPlayerGeometry(host: GeometryHost): void {
  const rect = (
    name: string,
    selector: string,
    find: (self: number, args: GuestArguments) => Rect | Promise<Rect>,
  ) =>
    host.structure(
      name,
      false,
      selector,
      structureMethod(async (self, args, destination) => {
        (await find(self, args)).forEach((value, index) =>
          host.write(destination + index * WORD_BYTES, floatBits(value)),
        );
      }),
    );
  for (const selector of ["bounds", "imageCropRect"])
    rect(ARTWORK, selector, async (self) => {
      const image = Number(await host.send(self, "imageWithSize:", [0, 0])),
        [width = 0, height = 0] = image
          ? await host.sendStructure(image, "size", [], SIZE_WORDS)
          : [];
      return [0, 0, floatFromBits(width), floatFromBits(height)];
    });
  rect(VOLUME, "volumeSliderRectForBounds:", (_self, args) => rectArgument(args, 0));
  // There is no route to choose, so the button for it takes no room.
  rect(VOLUME, "routeButtonRectForBounds:", (_self, args) => {
    const [x, y, width] = rectArgument(args, 0);
    return [x + width, y, 0, 0];
  });
  rect(VOLUME, "volumeThumbRectForBounds:volumeSliderRect:value:", (_self, args) => {
    const [x, y, width, height] = rectArgument(args, RECT_WORDS),
      value = floatFromBits(args(RECT_WORDS + RECT_WORDS));
    return [x + Math.min(1, Math.max(0, value)) * Math.max(0, width - height), y, height, height];
  });
}
