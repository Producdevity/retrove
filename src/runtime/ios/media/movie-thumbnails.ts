import { doubleFromBigInt, doubleFromBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { postMovie } from "./movie-notices";
import type { MovieContext, MovieMethod } from "./movie-state";

const FINISHED = "MPMoviePlayerThumbnailImageRequestDidFinishNotification";
const ImageKey = {
  Image: "MPMoviePlayerThumbnailImageKey",
  Time: "MPMoviePlayerThumbnailTimeKey",
  Error: "MPMoviePlayerThumbnailErrorKey",
} as const;
/** MPMovieTimeOptionExact; the other option takes the nearest key frame. */
const EXACT = 1;
const ERROR_DOMAIN = "MediaPlayerErrorDomain";
const NO_IMAGE = -1;

/** Pictures of a movie at single times, from a decoder of their own. */
export function installMovieThumbnails(
  context: MovieContext,
  method: (selector: string, implementation: MovieMethod) => void,
): void {
  const { host } = context,
    /** Counts what was cancelled, so that requests from before that end. */
    rounds = new Map<number, number>(),
    round = (self: number) => rounds.get(self) ?? 0;
  const picture = async (url: number, seconds: number, option: number): Promise<number> => {
    if (!url || !(seconds >= 0) || !host.media) return 0;
    return host.media.thumbnail(url, seconds, option === EXACT);
  };
  const failure = () =>
    host.send(host.names.get("NSError"), "errorWithDomain:code:userInfo:", [
      host.string(ERROR_DOMAIN),
      NO_IMAGE,
      0,
    ]);
  method("thumbnailImageAtTime:timeOption:", (self, args) =>
    picture(
      context.state(self).url,
      doubleFromBits(args(Argument.First), args(Argument.Second)),
      args(Argument.Third),
    ),
  );
  method("cancelAllThumbnailImageRequests", (self) => {
    rounds.set(self, round(self) + 1);
  });
  method("requestThumbnailImagesAtTimes:timeOption:", async (self, args) => {
    const [times, option] = [args(Argument.First), args(Argument.Second)],
      { url } = context.state(self),
      begun = round(self),
      count = Number(await host.send(times, "count"));
    host.retain(times);
    host.retain(self);
    const next = async (index: number): Promise<void> => {
      if (index >= count || round(self) !== begun) {
        await host.release(times);
        await host.release(self);
        return;
      }
      const time = Number(await host.send(times, "objectAtIndex:", [index])),
        seconds = await host.send(time, "doubleValue"),
        image =
          typeof seconds === "bigint" ? await picture(url, doubleFromBigInt(seconds), option) : 0;
      if (round(self) === begun)
        await postMovie(host, FINISHED, self, {
          [ImageKey.Time]: time,
          ...(image ? { [ImageKey.Image]: image } : { [ImageKey.Error]: await failure() }),
        });
      host.later(() => next(index + 1));
    };
    host.later(() => next(0));
  });
}
