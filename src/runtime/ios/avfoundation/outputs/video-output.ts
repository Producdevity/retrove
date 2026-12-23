import { f64 } from "../../libc/float-words";
import { GuestRaise } from "../../objc/guest-raise";
import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { timeFromSeconds } from "../../media/core-media-time";
import { MediaReadyState } from "../../media/movie-loading";
import { trackObjects } from "../asset";
import { ItemStatus, MediaType } from "../constants";
import { isDrawable } from "../frames/element-frames";
import { turnedBack } from "../frames/geometry";
import type { Picture } from "../frames/picture";
import { isPictureFormat } from "../frames/pixels";
import type { ReadingContext } from "../reading/context";
import { INVALID_ARGUMENT } from "../reading/instances";
import { pictureFormat } from "../reading/open-outputs";
import type { ItemState } from "../state";
import { TIME_WORDS, writeTime } from "../time";
import type { TrackInfo } from "../track-probe";
import type { ItemOutputs, OutputState } from "./output-state";

const VIDEO_OUTPUT = "AVPlayerItemVideoOutput";
const FRAME_TIMESCALE = 30000;
/** Pictures in a second of a video whose file does not say. */
const DEFAULT_FRAME_RATE = 30;
/** Keeps a time right at the start of a picture from counting as the one before. */
const ROUNDING = 1e-3;

interface Shown {
  readonly number: number;
  readonly seconds: number;
  readonly info: TrackInfo;
}

/** The picture that an item's element shows; undefined when there is none. */
async function shownPicture(
  { host, registry }: ReadingContext,
  item: ItemState | undefined,
): Promise<Shown | undefined> {
  if (item?.media.status !== ItemStatus.ReadyToPlay || item.media.pictureOff) return undefined;
  const { surface } = item.media;
  if (surface.readyState < MediaReadyState.CurrentData || !surface.videoWidth) return undefined;
  const info = (await trackObjects(host, registry, item.asset))
    .flatMap((track) => registry.tracks.get(track)?.info ?? [])
    .find(({ mediaType }) => mediaType === MediaType.Video);
  if (!info) return undefined;
  const rate = info.frameRate || DEFAULT_FRAME_RATE,
    number = Math.floor(surface.currentTime * rate + ROUNDING);
  return { number, seconds: number / rate, info };
}

/** The element's picture; a decoder that gives out its pixels saves a detour over a canvas. */
function elementPicture(item: ItemState): Picture | undefined {
  const { surface, node } = item.media;
  if (!isDrawable(node)) return undefined;
  const size = { width: surface.videoWidth, height: surface.videoHeight };
  try {
    const frame = new VideoFrame(node);
    return { source: frame, frame, ...size, close: () => frame.close() };
  } catch {
    return { source: node, ...size, close: () => undefined };
  }
}

async function copyPixels(
  context: ReadingContext,
  item: ItemState,
  { info }: Shown,
  state: OutputState,
): Promise<number> {
  const { host, maker, canvas } = context,
    picture = elementPicture(item);
  if (!picture || !state.format) return 0;
  const upright = turnedBack(picture, info.transform, canvas);
  try {
    return await maker.pixels(upright, state.format);
  } catch (error) {
    // The browser keeps the pixels of media from other sites to itself.
    if (!(error instanceof DOMException)) throw error;
    host.note("The pictures of a video cannot be read", error.message);
    return 0;
  } finally {
    upright.close();
  }
}

/** Tells a delegate that waits for it that there are pictures again. */
export function announce(context: ReadingContext, outputs: ItemOutputs, self: number): void {
  const state = outputs.states.find(self),
    item = outputs.item(self);
  if (!state?.waiting || item?.media.status !== ItemStatus.ReadyToPlay) return;
  state.waiting = false;
  const { host } = context;
  host.later(async () => {
    const delegate = outputs.states.find(self)?.delegate;
    if (delegate) await host.send(delegate, "outputMediaDataWillChange:", [self], true);
  });
}

/** AVPlayerItemVideoOutput: the pictures of a playing item as pixel buffers. */
export function installVideoOutput(context: ReadingContext, outputs: ItemOutputs): void {
  const { host } = context,
    { states } = outputs;
  const method = (selector: string, implementation: HostMethod) =>
    host.method(VIDEO_OUTPUT, false, selector, implementation);
  method("initWithPixelBufferAttributes:", (self, args) => {
    const format = pictureFormat(context, args(Argument.First));
    if (!isPictureFormat(format.code))
      throw new GuestRaise(
        INVALID_ARGUMENT,
        "*** -[AVPlayerItemVideoOutput initWithPixelBufferAttributes:] unsupported pixel format",
      );
    return outputs.create(self, format);
  });
  method("hasNewPixelBufferForItemTime:", async (self) => {
    const shown = await shownPicture(context, outputs.item(self));
    return Number(shown !== undefined && shown.number !== states.get(self).taken);
  });
  method("copyPixelBufferForItemTime:itemTimeForDisplay:", async (self, args) => {
    const display = args(TIME_WORDS),
      state = states.get(self),
      item = outputs.item(self),
      shown = await shownPicture(context, item);
    if (!item || !shown || shown.number === state.taken) return 0;
    state.taken = shown.number;
    const buffer = await copyPixels(context, item, shown, state);
    if (display) writeTime(host, display, timeFromSeconds(shown.seconds, FRAME_TIMESCALE));
    return buffer;
  });
  method("requestNotificationOfMediaDataChangeWithAdvanceInterval:", (self, args) => {
    const state = states.get(self);
    state.advance = f64(args, 0);
    state.waiting = true;
    announce(context, outputs, self);
  });
}
