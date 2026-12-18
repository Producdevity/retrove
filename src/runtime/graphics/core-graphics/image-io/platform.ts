import { createQuartzImage, quartzPixels } from "../quartz-images";
import type { QuartzObjects } from "../quartz-objects";
import type { ImageIoHost, ImageIoPlatform } from "./host";

/** What ImageIO borrows from the Quartz object table and the file readers. */
export function imageIoPlatform(
  objects: QuartzObjects,
  host: ImageIoHost,
  services: Pick<ImageIoPlatform, "readFile" | "urlPath" | "providerBytes" | "decode">,
): ImageIoPlatform {
  return {
    host,
    ...services,
    get consumers() {
      return objects.consumers;
    },
    memory: {
      allocate: (size) => objects.heap.zero(size),
      free: (pointer) => objects.heap.free(pointer),
    },
    image: (pointer) => {
      const image = quartzPixels(objects, pointer);
      return image ? { width: image.width, height: image.height, rgba: image.rgba } : undefined;
    },
    createImage: ({ width, height, rgba }) => createQuartzImage(objects, width, height, rgba),
    color: (pointer) => {
      const [red = 0, green = 0, blue = 0] = objects.colors.rgba(pointer) ?? [];
      return objects.colors.has(pointer) ? [red, green, blue] : undefined;
    },
  };
}
