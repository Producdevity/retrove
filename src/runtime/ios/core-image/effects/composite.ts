import { intersection, union, type Area } from "../image/area";
import { Channel, CHANNELS, picture, type Picture } from "../image/raster";
import { NOTHING } from "../image/sources";
import { mix } from "./pointwise";
import { Key, type FilterOutput, type FilterOutputs } from "./inputs";
import { blendOutputs } from "./blend";

/** Combines one premultiplied channel of two pixels, given their alphas. */
type Combine = (source: number, below: number, sourceAlpha: number, belowAlpha: number) => number;

function combined(source: Picture, below: Picture, extent: Area, combine: Combine): Picture {
  return picture(extent, (area) => {
    const over = source.render(area).data,
      raster = below.render(area),
      { data } = raster;
    for (let at = 0; at < data.length; at += CHANNELS) {
      const sourceAlpha = over[at + Channel.Alpha] ?? 0,
        belowAlpha = data[at + Channel.Alpha] ?? 0;
      for (let index = at; index < at + CHANNELS; index++)
        data[index] = Math.min(
          1,
          combine(over[index] ?? 0, data[index] ?? 0, sourceAlpha, belowAlpha),
        );
    }
    return raster;
  });
}
type Extent = (source: Area, below: Area) => Area;
const composite =
  (extent: Extent, combine: Combine): FilterOutput =>
  (inputs) => {
    const source = inputs.image(Key.Image),
      below = inputs.image(Key.Background) ?? NOTHING;
    return source && combined(source, below, extent(source.extent, below.extent), combine);
  };
const onlyBelow: Extent = (_, below) => below;
const onlySource: Extent = (source) => source;

/** Mixes the target in as `share` says for each pixel of the mask. */
function masked(channel: number): FilterOutput {
  return (inputs) => {
    const source = inputs.image(Key.Image);
    if (!source) return undefined;
    const below = inputs.image(Key.Background) ?? NOTHING,
      mask = inputs.image(Key.Mask) ?? NOTHING,
      extent = union(below.extent, intersection(source.extent, mask.extent));
    return picture(extent, (area) => {
      const over = source.render(area).data,
        shares = mask.render(area).data,
        raster = below.render(area);
      raster.data.forEach((value, index) => {
        const share = shares[index - (index % CHANNELS) + channel] ?? 0;
        raster.data[index] = mix(value, over[index] ?? 0, share);
      });
      return raster;
    });
  };
}
const dissolve: FilterOutput = (inputs) => {
  const source = inputs.image(Key.Image),
    target = inputs.image(Key.Target);
  if (!source || !target) return undefined;
  const share = Math.min(1, Math.max(0, inputs.number(Key.Time)));
  return combined(source, target, union(source.extent, target.extent), (from, to) =>
    mix(from, to, share),
  );
};

export const compositeOutputs: FilterOutputs = {
  CISourceOverCompositing: composite(union, (over, below, alpha) => over + below * (1 - alpha)),
  CISourceAtopCompositing: composite(
    onlyBelow,
    (over, below, alpha, belowAlpha) => over * belowAlpha + below * (1 - alpha),
  ),
  CISourceInCompositing: composite(
    intersection,
    (over, _below, _alpha, belowAlpha) => over * belowAlpha,
  ),
  CISourceOutCompositing: composite(
    onlySource,
    (over, _below, _alpha, belowAlpha) => over * (1 - belowAlpha),
  ),
  CIAdditionCompositing: composite(union, (over, below) => over + below),
  CIMultiplyCompositing: composite(intersection, (over, below) => over * below),
  CIMaximumCompositing: composite(union, (over, below) => Math.max(over, below)),
  CIMinimumCompositing: composite(intersection, (over, below) => Math.min(over, below)),
  CIBlendWithMask: masked(Channel.Green),
  CIBlendWithAlphaMask: masked(Channel.Alpha),
  CIDissolveTransition: dissolve,
  ...blendOutputs,
};
