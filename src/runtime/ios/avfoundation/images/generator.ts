import { CMTimeFlags, secondsOfTime } from "../../media/core-media-time";
import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { GuestRaise } from "../../objc/guest-raise";
import { structureMethod } from "../../uikit/host";
import { trackObjects } from "../asset";
import { AvError, AV_ERROR_DOMAIN, MediaType } from "../constants";
import { MediaFailure } from "../element";
import { FrameFinder } from "../frames/frame-at";
import type { Tolerance } from "../frames/frame-at";
import { boundsOf, trackPicture } from "../frames/geometry";
import type { Size } from "../frames/geometry";
import type { Picture } from "../frames/picture";
import type { ReadingContext } from "../reading/context";
import { floatArguments, timeArgument } from "../reading/guest-values";
import { Instances, INVALID_ARGUMENT, releaseAll, replace } from "../reading/instances";
import { readTime, secondsTime, TIME_WORDS, timeWords, writeSize, writeTime } from "../time";
import type { VideoMedia } from "../timeline/library";
import { ticks } from "../timeline/timeline";
import type { Time } from "../../media/time/rational";
import { IDENTITY_TRANSFORM } from "../track-probe";
import type { TrackTransform } from "../track-probe";
import { usablePlan, videoLayers } from "../compositing/composition-output";
import { Compositor } from "../compositing/compositor";

const GENERATOR = "AVAssetImageGenerator";
/** AVAssetImageGeneratorResult. */
const Result = { Succeeded: 0, Failed: 1, Cancelled: 2 } as const;
const CLEAN_APERTURE = "CleanAperture";
const ANY_TIME: Time = {
  ...ticks(0, 1),
  flags: CMTimeFlags.Valid | CMTimeFlags.PositiveInfinity,
};
const NEVER: Time = { ...ticks(0, 1), timescale: 0, flags: 0 };

interface GeneratorState {
  readonly asset: number;
  tolerance: Tolerance;
  maximum: Size;
  turned: boolean;
  /** Retained: the aperture mode and the video composition. */
  aperture: number;
  composition: number;
  finder: Promise<FrameFinder> | undefined;
  /** Changes when the pictures that are still wanted are cancelled. */
  round: number;
  queue: Promise<void>;
}
interface Made {
  readonly image: number;
  readonly time: Time;
}

/** Makes CGImages from the first video track of an asset. */
class Images {
  readonly states = new Instances<GeneratorState>(GENERATOR);
  constructor(private readonly context: ReadingContext) {}

  async at(state: GeneratorState, time: Time): Promise<Made> {
    if (state.composition) return this.#composed(state, time);
    state.finder ??= this.#finder(state.asset);
    const finder = await state.finder;
    if (!(secondsOfTime(time) > -Infinity)) throw missing();
    const found = await finder.at(time, state.tolerance);
    if (!found) throw missing();
    try {
      return { image: this.#draw(state, found.picture, found.media), time: found.time };
    } finally {
      found.picture.close();
    }
  }
  /** A picture that a video composition puts together. */
  async #composed({ asset, composition, maximum }: GeneratorState, time: Time): Promise<Made> {
    const { host, registry } = this.context,
      plan = usablePlan(this.context, composition),
      layers = await videoLayers(this.context, await trackObjects(host, registry, asset)),
      compositor = new Compositor(plan, layers, { start: time, duration: plan.frame });
    try {
      const made = await compositor.next();
      if (!made) throw missing();
      const image = this.#image(made.picture, made.picture, IDENTITY_TRANSFORM, maximum);
      return { image, time };
    } finally {
      compositor.close();
    }
  }
  async #finder(asset: number): Promise<FrameFinder> {
    const { host, registry } = this.context,
      local = await registry.asset(asset).source.isLocal(),
      tracks = local ? await trackObjects(host, registry, asset) : [],
      video = tracks.find(
        (track) => registry.tracks.get(track)?.info.mediaType === MediaType.Video,
      ),
      timeline = video && (await this.context.timeline(video));
    if (!timeline || timeline.kind !== "video")
      throw new MediaFailure(
        AvError.OperationNotSupportedForAsset,
        "The asset has no video that can be read",
      );
    const { duration } = await registry.asset(asset).source.load();
    return new FrameFinder(timeline.parts, { ...secondsTime(duration), epoch: 0n });
  }
  #draw({ maximum, turned }: GeneratorState, picture: Picture, { track }: VideoMedia): number {
    const shown = trackPicture(track),
      size = shown.width && shown.height ? shown : picture,
      transform = turned ? shown.transform : IDENTITY_TRANSFORM;
    return this.#image(picture, size, transform, maximum);
  }
  /** A CGImage of a picture that is shown at a size and then turned, no larger than `maximum`. */
  #image(picture: Picture, size: Size, transform: TrackTransform, maximum: Size): number {
    const bounds = boundsOf(size, transform),
      scale = Math.min(
        1,
        (maximum.width || Infinity) / bounds.width,
        (maximum.height || Infinity) / bounds.height,
      ),
      width = Math.max(1, Math.round(bounds.width * scale)),
      height = Math.max(1, Math.round(bounds.height * scale));
    const { a, b, c, d } = transform,
      { canvas, host } = this.context,
      context = canvas.context(width, height);
    const [x, y] = [bounds.x - transform.tx, bounds.y - transform.ty];
    context.setTransform(a * scale, b * scale, c * scale, d * scale, -x * scale, -y * scale);
    context.drawImage(picture.source, 0, 0, size.width, size.height);
    return host.createImage(width, height, context.getImageData(0, 0, width, height).data);
  }
}
const missing = () => new MediaFailure(AvError.NoImageAtTime, "The asset has no picture there");
const codeOf = (error: unknown): number => {
  if (error instanceof MediaFailure) return error.code;
  throw error;
};

function installCreation({ host, registry }: ReadingContext, images: Images): void {
  const create = (self: number, asset: number): number => {
    if (!registry.assets.has(asset))
      throw new GuestRaise(
        INVALID_ARGUMENT,
        "*** -[AVAssetImageGenerator initWithAsset:] invalid parameter asset",
      );
    return images.states.add(self, {
      asset: host.retain(asset),
      tolerance: { before: ANY_TIME, after: ANY_TIME },
      maximum: { width: 0, height: 0 },
      turned: false,
      aperture: 0,
      composition: 0,
      finder: undefined,
      round: 0,
      queue: Promise.resolve(),
    });
  };
  host.method(GENERATOR, false, "initWithAsset:", (self, args) =>
    create(self, args(Argument.First)),
  );
  host.method(GENERATOR, true, "assetImageGeneratorWithAsset:", (_, args) =>
    host.autorelease(create(host.alloc(host.classNamed(GENERATOR)), args(Argument.First))),
  );
}

function installOptions({ host }: ReadingContext, { states }: Images): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(GENERATOR, false, selector, implementation);
  method("asset", (self) => states.get(self).asset);
  method("customVideoCompositor", () => 0);
  method("appliesPreferredTrackTransform", (self) => Number(states.get(self).turned));
  method("setAppliesPreferredTrackTransform:", (self, args) => {
    states.get(self).turned = !!args(Argument.First);
  });
  method("apertureMode", (self) => states.get(self).aperture || host.constant(CLEAN_APERTURE));
  method("setApertureMode:", (self, args) => {
    const state = states.get(self);
    return replace(host, state.aperture, args(Argument.First), (kept) => (state.aperture = kept));
  });
  method("videoComposition", (self) => states.get(self).composition);
  method("setVideoComposition:", (self, args) => {
    const state = states.get(self);
    return replace(
      host,
      state.composition,
      args(Argument.First),
      (kept) => (state.composition = kept),
    );
  });
  host.structure(
    GENERATOR,
    false,
    "maximumSize",
    structureMethod((self, _args, destination) => {
      const { width, height } = states.get(self).maximum;
      writeSize(host, destination, width, height);
    }),
  );
  method("setMaximumSize:", (self, args) => {
    const [width = 0, height = 0] = floatArguments(args, 0, Argument.Third);
    states.get(self).maximum = { width, height };
  });
  for (const [getter, setter, name] of [
    ["requestedTimeToleranceBefore", "setRequestedTimeToleranceBefore:", "before"],
    ["requestedTimeToleranceAfter", "setRequestedTimeToleranceAfter:", "after"],
  ] as const) {
    host.structure(
      GENERATOR,
      false,
      getter,
      structureMethod((self, _args, destination) =>
        writeTime(host, destination, states.get(self).tolerance[name]),
      ),
    );
    method(setter, (self, args) => {
      const state = states.get(self);
      state.tolerance = { ...state.tolerance, [name]: timeArgument(args, Argument.First) };
    });
  }
}

function installGenerating({ host, maker }: ReadingContext, images: Images): void {
  host.method(GENERATOR, false, "copyCGImageAtTime:actualTime:error:", async (self, args) => {
    const [actual, slot] = [args(TIME_WORDS), args(TIME_WORDS + 1)];
    try {
      const { image, time } = await images.at(images.states.get(self), timeArgument(args, 0));
      if (actual) writeTime(host, actual, time);
      return image;
    } catch (error) {
      const code = codeOf(error);
      if (slot) host.write(slot, host.error(code, AV_ERROR_DOMAIN));
      return 0;
    }
  });
  /** Makes one picture of a series and hands it to the block. */
  const deliver = async (state: GeneratorState, round: number, time: Time, block: number) => {
    const reply = (image: number, actual: Time, result: number, error = 0) =>
      host.background(
        block,
        [...timeWords(time), image, ...timeWords(actual), result, error],
        async () => {
          await host.release(image);
          await host.release(error);
        },
      );
    if (state.round !== round) return reply(0, NEVER, Result.Cancelled);
    const made = await images.at(state, time).catch((error: unknown) => {
      if (error instanceof MediaFailure) return error.code;
      host.note("A picture cannot be made", error);
      return AvError.Unknown;
    });
    if (typeof made !== "number") return reply(made.image, made.time, Result.Succeeded);
    return reply(0, NEVER, Result.Failed, host.retain(host.error(made, AV_ERROR_DOMAIN)));
  };
  host.method(
    GENERATOR,
    false,
    "generateCGImagesAsynchronouslyForTimes:completionHandler:",
    async (self, args) => {
      const [array, handler] = [args(Argument.First), args(Argument.Second)],
        state = images.states.get(self),
        values = array ? [...maker.media.host.items(array)] : [],
        block = await host.copyBlock(handler),
        times: Time[] = [];
      for (const value of values) {
        const words = await host.sendStructure(value, "CMTimeValue", [], TIME_WORDS);
        times.push({ ...readTime((index) => words[index] ?? 0, 0), epoch: 0n });
      }
      const { round } = state;
      host.retain(self);
      const series = async () => {
        try {
          for (const time of times) await deliver(state, round, time, block);
        } finally {
          await host.releaseBlock(block);
          host.later(async () => await host.release(self));
        }
      };
      state.queue = state.queue
        .then(series)
        .catch((error: unknown) => host.note("A series of pictures ended early", error));
    },
  );
  host.method(GENERATOR, false, "cancelAllCGImageGeneration", (self) => {
    images.states.get(self).round++;
  });
}

/** AVAssetImageGenerator: still pictures of a movie, at once or in the background. */
export function installImageGenerator(context: ReadingContext): void {
  const { host } = context,
    images = new Images(context);
  installCreation(context, images);
  installOptions(context, images);
  installGenerating(context, images);
  host.method(GENERATOR, false, "dealloc", async (self) => {
    const state = images.states.take(self);
    if (state) {
      void state.finder?.then(
        (finder) => finder.close(),
        () => undefined,
      );
      await releaseAll(host, [state.asset, state.aperture, state.composition]);
    }
    host.destroy(self);
  });
}
