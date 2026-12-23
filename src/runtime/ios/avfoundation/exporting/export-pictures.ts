import { Compositor } from "../compositing/compositor";
import { secondsOfTime } from "../../media/core-media-time";
import { add, compare } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import { TrackFile } from "../container/writing/movie-file";
import { TimedSamples } from "../container/writing/timed-samples";
import { TimelineFrames } from "../frames/timeline-frames";
import type { TimedPicture } from "../frames/timeline-frames";
import { canvasContext } from "../frames/pixels";
import type { PictureSettings } from "../settings/picture-settings";
import type { Span } from "../timeline/timeline";
import { FrameScaler } from "../writing/buffer-pictures";
import { VIDEO_TIMESCALE } from "../writing/packet-sink";
import { microseconds, PictureEncoder } from "../writing/picture-encoder";
import type { ExportPictures } from "./export-source";

/** Hears how much of the time is done, and throws to end an export that was cancelled. */
export type Progress = (share: number) => void;

/** The frame for an encoder, taken from the decoder without a canvas where the size fits. */
function encoderFrame(
  scaler: FrameScaler,
  { picture, presentation }: TimedPicture,
  { width, height }: PictureSettings,
): VideoFrame {
  const timestamp = microseconds(presentation),
    { frame } = picture;
  const stored = frame?.visibleRect;
  return stored?.width === width &&
    stored.height === height &&
    frame?.displayWidth === width &&
    frame.displayHeight === height
    ? new VideoFrame(frame, { timestamp })
    : scaler.draw(picture.source, picture, timestamp);
}
/** Shows black between two parts of a track. */
async function encodeBlack(
  encoder: PictureEncoder,
  scaler: FrameScaler,
  { width, height }: PictureSettings,
  time: Time,
): Promise<void> {
  const { canvas } = canvasContext(width, height),
    size = { width: canvas.width, height: canvas.height };
  await encoder.encode(scaler.draw(canvas, size, microseconds(time)), time);
}

/** Decodes the pictures of a span, puts them together if there is a plan, and encodes them. */
export async function encodePictures(
  { layers, plan, transform }: ExportPictures,
  span: Span,
  settings: PictureSettings,
  progress: Progress,
): Promise<TimedSamples> {
  const { width, height } = settings,
    track = new TrackFile({
      handler: "vide",
      timescale: VIDEO_TIMESCALE,
      width,
      height,
      ...(transform ? { transform } : {}),
    }),
    samples = new TimedSamples(track),
    encoder = await PictureEncoder.open(settings, samples),
    source = plan
      ? new Compositor(plan, layers, span)
      : new TimelineFrames(layers[0]?.parts ?? [], span),
    scaler = new FrameScaler(settings),
    [start, length] = [secondsOfTime(span.start), secondsOfTime(span.duration)];
  let end: Time | undefined;
  try {
    for (let shown = await source.next(); shown; shown = await source.next()) {
      const { picture, presentation, duration } = shown;
      try {
        progress((secondsOfTime(presentation) - start) / length);
        if (end && compare(presentation, end) > 0)
          await encodeBlack(encoder, scaler, settings, end);
        await encoder.encode(encoderFrame(scaler, shown, settings), presentation);
      } finally {
        picture.close();
      }
      end = add(presentation, duration);
    }
    await encoder.finish();
  } finally {
    source.close();
    encoder.close();
  }
  return samples;
}
