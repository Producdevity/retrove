import { Channel, CHANNELS, picture, type Picture } from "../image/raster";

export const mix = (from: number, to: number, share: number): number => from + (to - from) * share;

/** Changes the pixel at `at`, whose color is not premultiplied. */
export type Kernel = (pixels: Float32Array, at: number) => void;

/** A picture with every pixel inside the extent changed on its own. */
export const recolored = (source: Picture, kernel: Kernel): Picture =>
  picture(source.extent, (area) => {
    const raster = source.render(area),
      { data } = raster;
    for (let at = 0; at < data.length; at += CHANNELS) {
      const alpha = data[at + Channel.Alpha] ?? 0;
      if (alpha > 0)
        for (let index = at; index < at + Channel.Alpha; index++)
          data[index] = (data[index] ?? 0) / alpha;
      kernel(data, at);
      const result = Math.min(1, Math.max(0, data[at + Channel.Alpha] ?? 0));
      data[at + Channel.Alpha] = result;
      for (let index = at; index < at + Channel.Alpha; index++)
        data[index] = (data[index] ?? 0) * result;
    }
    return raster;
  });
/** Changes red, green and blue by one curve. */
export const curved =
  (curve: (value: number) => number): Kernel =>
  (pixels, at) => {
    for (let index = at; index < at + Channel.Alpha; index++)
      pixels[index] = curve(pixels[index] ?? 0);
  };
