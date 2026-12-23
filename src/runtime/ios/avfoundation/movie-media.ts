import type { MovieMedia } from "../media/movie-state";
import { pointerResult } from "../objc/runtime-types";
import { AssetSource } from "./asset-source";
import { AvClass } from "./constants";
import type { AvHost } from "./host";
import { optional } from "./optional";
import type { AvRegistry } from "./state";
import { secondsTime, timeWords } from "./time";

const GENERATOR = "AVAssetImageGenerator";

/** What the movie players of MediaPlayer take from the classes of AVFoundation. */
export function movieMedia(host: AvHost, registry: AvRegistry): MovieMedia {
  const context = async () => {
    const { readingContext } = await import("./reading/context");
    return readingContext(host, registry);
  };
  return {
    log: (kind, video) =>
      optional(
        host,
        async () => ({ ...(await import("./logs/item-log")), context: await context() }),
        ({ movieLog, context: made }) => movieLog(made, kind, video),
        () => 0,
      ),
    metadata: (video) =>
      optional(
        host,
        async () => ({ ...(await import("./metadata/timed-metadata")), context: await context() }),
        ({ movieMetadata, context: made }) => movieMetadata(made, video),
        () => 0,
      ),
    async open(url) {
      const source = new AssetSource(host, () => host.locate(url)),
        src = await source.href();
      return { src, picture: await source.picture(), local: await source.isLocal() };
    },
    thumbnail: (url, seconds, exact) =>
      thumbnail(host, url, seconds, exact).catch((error: unknown) => {
        host.note("A movie gives no picture", String(error));
        return 0;
      }),
  };
}

/** A UIImage of a movie, which AVAssetImageGenerator makes. */
async function thumbnail(
  host: AvHost,
  url: number,
  seconds: number,
  exact: boolean,
): Promise<number> {
  const send = async (self: number, selector: string, args: number[] = []) =>
    pointerResult(await host.send(self, selector, args));
  const asset = await send(host.classNamed(AvClass.UrlAsset), "URLAssetWithURL:options:", [url, 0]),
    generator = await send(host.classNamed(GENERATOR), "assetImageGeneratorWithAsset:", [asset]),
    none = timeWords(secondsTime(0));
  await send(generator, "setAppliesPreferredTrackTransform:", [1]);
  if (exact)
    for (const side of ["Before", "After"])
      await send(generator, `setRequestedTimeTolerance${side}:`, none);
  const time = timeWords(secondsTime(Math.max(0, seconds))),
    image = await send(generator, "copyCGImageAtTime:actualTime:error:", [...time, 0, 0]);
  if (!image) return 0;
  const shown = await send(host.classNamed("UIImage"), "imageWithCGImage:", [image]);
  host.autorelease(image);
  return shown;
}
