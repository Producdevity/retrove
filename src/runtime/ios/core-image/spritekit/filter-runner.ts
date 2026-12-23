import { TexturePixels } from "../../spritekit/textures/pixels";
import { Key } from "../effects/inputs";
import { isBounded, type Area } from "../image/area";
import { PIXEL_CENTER, type Picture, type Raster } from "../image/raster";
import { pixelPicture, straightBytes } from "../image/sources";
import { drawnPixels } from "../objects/contexts";
import type { CoreImage } from "../objects/host";

export const pixelsOf = (raster: Raster): TexturePixels =>
  TexturePixels.of({ width: raster.width, height: raster.height, rgba: straightBytes(raster) });
export const pictureOf = ({ image, premultiplied }: TexturePixels): Picture | undefined =>
  image && pixelPicture(image, premultiplied);

/** Runs a CIFilter of the app on pictures. */
export class FilterRunner {
  constructor(readonly ci: CoreImage) {}

  async set(filter: number, key: string, value: number): Promise<void> {
    const { host } = this.ci;
    await host.send(filter, "setValue:forKey:", [value, host.string(key)]);
  }
  /** Puts the center of a filter that has one in the middle of the picture. */
  async center(filter: number, { left, bottom, right, top }: Area): Promise<void> {
    const { host } = this.ci,
      keys = host.items(await host.object(filter, "inputKeys")).map((key) => host.text(key));
    if (keys.includes(Key.Center))
      await this.set(
        filter,
        Key.Center,
        this.ci.vector([(left + right) * PIXEL_CENTER, (bottom + top) * PIXEL_CENTER]),
      );
  }
  /** The output's pixels, as large as the first picture when the output has no end. */
  async run(
    filter: number,
    inputs: readonly (readonly [string, Picture])[],
  ): Promise<Raster | undefined> {
    for (const [key, picture] of inputs) await this.set(filter, key, this.ci.image(picture));
    const output = this.ci.images.get(await this.ci.host.object(filter, "outputImage")),
      input = inputs[0]?.[1];
    if (!output || !input) return undefined;
    return drawnPixels(output, isBounded(output.extent) ? output.extent : input.extent);
  }
}
