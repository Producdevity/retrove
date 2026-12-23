import { Argument } from "../objc/host";
import type { MovieContext, MovieMethod } from "./movie-state";

const FINISHED = "MPMoviePlayerThumbnailImageRequestDidFinishNotification";
const TIME_KEY = "MPMoviePlayerThumbnailTimeKey";
const ERROR_KEY = "MPMoviePlayerThumbnailErrorKey";
const ERROR_DOMAIN = "MediaPlayerErrorDomain";
const NO_IMAGE = -1;

/** Frames of a movie cannot be captured here, so every requested time answers with an error. */
export function installThumbnailRequests(
  context: MovieContext,
  method: (selector: string, implementation: MovieMethod) => void,
): void {
  const { host, players } = context;
  const classNamed = (name: string) => host.names.get(name);
  const report = async (self: number, time: number): Promise<void> => {
    const error = await host.send(classNamed("NSError"), "errorWithDomain:code:userInfo:", [
      host.string(ERROR_DOMAIN),
      NO_IMAGE,
      0,
    ]);
    const info = await host.send(classNamed("NSMutableDictionary"), "dictionary");
    await host.send(info, "setObject:forKey:", [time, host.string(TIME_KEY)]);
    await host.send(info, "setObject:forKey:", [error, host.string(ERROR_KEY)]);
    const center = await host.send(classNamed("NSNotificationCenter"), "defaultCenter");
    const notification = [host.string(FINISHED), self, info];
    await host.send(center, "postNotificationName:object:userInfo:", notification);
  };
  const waiting = new Map<number, number[]>();
  const cancel = async (self: number): Promise<void> => {
    const times = waiting.get(self)?.splice(0) ?? [];
    waiting.delete(self);
    for (const time of times) await host.release(time);
  };
  method("cancelAllThumbnailImageRequests", cancel);
  method("requestThumbnailImagesAtTimes:timeOption:", async (self, args) => {
    const times = args(Argument.First),
      count = times ? Number(await host.send(times, "count")) : 0;
    context.state(self);
    const queue = waiting.get(self) ?? [];
    waiting.set(self, queue);
    for (let index = 0; index < count; index++)
      queue.push(host.retain(Number(await host.send(times, "objectAtIndex:", [index]))));
    host.later(async () => {
      for (let time = queue.shift(); time !== undefined; time = queue.shift()) {
        if (players.has(self)) await report(self, time);
        await host.release(time);
      }
    });
  });
}
