import { floatBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import type { HostMethod } from "../objc/host";
import { structureMethod } from "../uikit/host";
import { AssetKey, ASSET_KEYS, AvClass, AvError, AV_ERROR_DOMAIN, KeyStatus } from "./constants";
import { AssetSource } from "./asset-source";
import type { AssetInfo } from "./asset-source";
import type { AvHost } from "./host";
import { INVALID_TIME, secondsTime, writeSize, writeTime } from "./time";
import type { AvRegistry, AssetState } from "./state";
import { installTracks } from "./track";

const PREFERRED_RATE = 1;
const PREFERRED_VOLUME = 1;

export const loaded = async (state: AssetState): Promise<AssetInfo | undefined> =>
  state.source.load().catch(() => undefined);

/** Creates the AVURLAsset an app, or a player item made from a URL, plays. */
export function createAsset(host: AvHost, registry: AvRegistry, self: number, url: number): number {
  registry.assets.set(self, {
    url: host.retain(url),
    source: new AssetSource(host, () => host.locate(url)),
    tracks: [],
    owned: [],
  });
  return self;
}

export async function trackObjects(
  host: AvHost,
  registry: AvRegistry,
  self: number,
): Promise<number[]> {
  const state = registry.asset(self);
  const info = await loaded(state);
  if (!info) return [];
  if (state.tracks.length === 0) {
    for (const track of info.tracks) {
      const pointer = host.alloc(host.classNamed(AvClass.Track));
      registry.tracks.set(pointer, { asset: self, info: track, segments: [] });
      state.tracks.push(pointer);
    }
  }
  return state.tracks;
}

function installFactories(host: AvHost, registry: AvRegistry): void {
  const urlAsset = () => host.classNamed(AvClass.UrlAsset);
  host.method(AvClass.Asset, true, "assetWithURL:", (_, args) =>
    host.autorelease(createAsset(host, registry, host.alloc(urlAsset()), args(Argument.First))),
  );
  host.method(AvClass.UrlAsset, true, "URLAssetWithURL:options:", (_, args) =>
    host.autorelease(createAsset(host, registry, host.alloc(urlAsset()), args(Argument.First))),
  );
  host.method(AvClass.UrlAsset, false, "initWithURL:options:", (self, args) =>
    createAsset(host, registry, self, args(Argument.First)),
  );
  host.method(AvClass.UrlAsset, false, "URL", (self) => registry.asset(self).url);
}

function installLoading(host: AvHost, registry: AvRegistry): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.Asset, false, selector, implementation);
  method("loadValuesAsynchronouslyForKeys:completionHandler:", async (self, args) => {
    const state = registry.asset(self);
    const block = args(Argument.Second);
    const copy = block ? await host.copyBlock(block) : 0;
    const finished = loaded(state);
    if (!copy) return;
    void finished.then(() =>
      host.later(async () => {
        try {
          await host.callBlock(copy, []);
        } finally {
          await host.releaseBlock(copy);
        }
      }),
    );
  });
  method("statusOfValueForKey:error:", (self, args) => {
    const state = registry.asset(self);
    const known = ASSET_KEYS.includes(host.text(args(Argument.First)));
    const status = known ? state.source.status : KeyStatus.Failed;
    const failed = status === KeyStatus.Failed;
    const target = args(Argument.Second);
    if (failed && target)
      host.write(
        target,
        host.error(state.source.failure?.code ?? AvError.Unknown, AV_ERROR_DOMAIN),
      );
    return status;
  });
}

function installProperties(host: AvHost, registry: AvRegistry): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.Asset, false, selector, implementation);
  host.structure(
    AvClass.Asset,
    false,
    AssetKey.Duration,
    structureMethod(async (self, _args, destination) => {
      const info = await loaded(registry.asset(self));
      writeTime(host, destination, info ? secondsTime(info.duration) : INVALID_TIME);
    }),
  );
  host.structure(
    AvClass.Asset,
    false,
    AssetKey.NaturalSize,
    structureMethod(async (self, _args, destination) => {
      const info = await loaded(registry.asset(self));
      writeSize(host, destination, info?.width ?? 0, info?.height ?? 0);
    }),
  );
  method("isPlayable", async (self) => Number(!!(await loaded(registry.asset(self)))?.playable));
  // Only media on the device can be read; the rest is streamed.
  for (const flag of ["isExportable", "isReadable", "isComposable"])
    method(flag, async (self) => {
      const { source } = registry.asset(self);
      return Number((await source.isLocal()) && !!(await source.load().catch(() => undefined)));
    });
  method("hasProtectedContent", () => 0);
  method("providesPreciseDurationAndTiming", () => 0);
  method("preferredRate", () => floatBits(PREFERRED_RATE));
  method("preferredVolume", () => floatBits(PREFERRED_VOLUME));
  method(AssetKey.Tracks, async (self) => host.array(await trackObjects(host, registry, self)));
  method("tracksWithMediaType:", async (self, args) => {
    const type = host.text(args(Argument.First));
    const all = await trackObjects(host, registry, self);
    return host.array(all.filter((track) => registry.tracks.get(track)?.info.mediaType === type));
  });
  method("trackWithTrackID:", async (self, args) => {
    const id = args(Argument.First),
      all = await trackObjects(host, registry, self);
    return all.find((track) => registry.tracks.get(track)?.info.id === id) ?? 0;
  });
}

export function installAssets(host: AvHost, registry: AvRegistry): void {
  host.hostClass(AvClass.Asset, AvClass.Object);
  host.hostClass(AvClass.UrlAsset, AvClass.Asset);
  installFactories(host, registry);
  installLoading(host, registry);
  installProperties(host, registry);
  installTracks(host, registry);
  host.method(AvClass.Asset, false, "dealloc", async (self) => {
    const state = registry.assets.get(self);
    registry.assets.delete(self);
    if (state) {
      state.source.close();
      for (const object of [...state.tracks, ...state.owned]) await host.release(object);
      await host.release(state.url);
    }
    host.destroy(self);
  });
}
