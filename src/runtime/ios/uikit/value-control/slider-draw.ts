import { GeometryField } from "../../abi/scalars";
import { Slider } from "./model";
import type { Rect, SliderState, Sliders } from "./slider-state";

const Paint = {
  Minimum: "rgb(0,122,255)",
  Maximum: "rgb(181,181,181)",
  Thumb: "rgb(255,255,255)",
  Border: "rgba(0,0,0,0.15)",
  Shadow: "rgba(0,0,0,0.3)",
} as const;
const DISABLED_ALPHA = 0.5;
const SHADOW_BLUR = 2;
const FULL_TURN = Math.PI + Math.PI;

function drawValueImages(
  sliders: Sliders,
  state: SliderState,
  context: CanvasRenderingContext2D,
  bounds: Rect,
) {
  for (const [key, left] of [
    ["minimumValueImage", true],
    ["maximumValueImage", false],
  ] as const) {
    const image = state.held.get(key),
      [width, height] = sliders.host.imageSize(image);
    if (image)
      sliders.host.drawImage(
        image,
        context,
        left
          ? bounds[GeometryField.X]
          : bounds[GeometryField.X] + bounds[GeometryField.Width] - width,
        bounds[GeometryField.Y] + (bounds[GeometryField.Height] - height) * Slider.Half,
        width,
        height,
      );
  }
}

function drawTracks(
  sliders: Sliders,
  self: number,
  context: CanvasRenderingContext2D,
  track: Rect,
  split: number,
) {
  const state = sliders.get(self),
    [trackX, trackY, trackWidth, trackHeight] = track;
  for (const [kind, key, fallback, from, to] of [
    ["minimumTrack", "minimumTrackTintColor", Paint.Minimum, trackX, split],
    ["maximumTrack", "maximumTrackTintColor", Paint.Maximum, split, trackX + trackWidth],
  ] as const) {
    const image = sliders.imageFor(self, kind);
    if (image) {
      const [, height] = sliders.host.imageSize(image);
      sliders.host.drawImage(
        image,
        context,
        from,
        trackY + (trackHeight - height) * Slider.Half,
        to - from,
        height,
      );
    } else {
      context.fillStyle = sliders.host.css(state.held.get(key)) ?? fallback;
      context.fillRect(from, trackY, Math.max(0, to - from), trackHeight);
    }
  }
}

export function drawSlider(
  sliders: Sliders,
  self: number,
  context: CanvasRenderingContext2D,
): void {
  const { host, controls } = sliders,
    state = sliders.get(self),
    bounds = host.view(self).bounds,
    track = sliders.track(self, bounds),
    thumb = sliders.thumb(self, track, state.value);
  const [thumbX, thumbY, thumbWidth, thumbHeight] = thumb,
    split = thumbX + thumbWidth * Slider.Half;
  context.save();
  if (!controls.get(self).enabled) context.globalAlpha = DISABLED_ALPHA;
  drawValueImages(sliders, state, context, bounds);
  drawTracks(sliders, self, context, track, split);
  const thumbImage = sliders.imageFor(self, "thumb");
  if (thumbImage) host.drawImage(thumbImage, context, thumbX, thumbY, thumbWidth, thumbHeight);
  else {
    context.shadowColor = Paint.Shadow;
    context.shadowBlur = SHADOW_BLUR;
    context.fillStyle = host.css(state.held.get("thumbTintColor")) ?? Paint.Thumb;
    context.beginPath();
    context.arc(split, thumbY + thumbHeight * Slider.Half, thumbWidth * Slider.Half, 0, FULL_TURN);
    context.fill();
    context.shadowColor = "transparent";
    context.strokeStyle = Paint.Border;
    context.stroke();
  }
  context.restore();
}
