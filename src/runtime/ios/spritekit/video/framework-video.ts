import type { FrameworkExports, FrameworkHost } from "../../frameworks/framework";
import { SkClass } from "../constants";
import { Properties, type SkHost } from "../host";
import { contentOf, type SpriteContent } from "../nodes/node-state";
import { VideoPicture, whenSizeKnown } from "./video-picture";

const CLASS = SkClass.Video;
const PLAYER = "AVPlayer";
const LAYER = "AVPlayerLayer";
const PAIR = 2;

interface Video {
  readonly player: number;
  /** Never shown; it leads to the video element of the player's current item. */
  readonly layer: number;
  readonly picture: VideoPicture;
  /** The app has given the node a size, which the video's own no longer replaces. */
  sized: boolean;
  /** Aborted with the node. */
  readonly closing: AbortController;
}

const isVideo = (element: HTMLElement): element is HTMLVideoElement => "videoWidth" in element;

/** The ways to make a node that end in initWithAVPlayer:. */
function installSources(host: SkHost): void {
  const withURL = async (self: number, url: number): Promise<number> => {
    const player = url
      ? await host.object(host.alloc(host.classNamed(PLAYER)), "initWithURL:", [url])
      : 0;
    const node = await host.object(self, "initWithAVPlayer:", [player]);
    if (player) await host.release(player);
    return node;
  };
  host.method(CLASS, false, "initWithVideoURL:", (self, args) => withURL(self, args(0)));
  host.method(CLASS, false, "initWithVideoFileNamed:", async (self, args) => {
    const bundle = await host.object(host.classNamed("NSBundle"), "mainBundle");
    return withURL(self, await host.object(bundle, "URLForResource:withExtension:", [args(0), 0]));
  });
  for (const [selector, initializer] of [
    ["videoNodeWithAVPlayer:", "initWithAVPlayer:"],
    ["videoNodeWithVideoURL:", "initWithVideoURL:"],
    ["videoNodeWithVideoFileNamed:", "initWithVideoFileNamed:"],
  ] as const)
    host.method(CLASS, true, selector, async (self, args) =>
      host.autorelease(await host.object(host.alloc(self), initializer, [args(0)])),
    );
}

/** SKVideoNode: a node that shows what an AVPlayer plays. */
export function install({ core }: FrameworkHost): FrameworkExports {
  const { spriteKit, layerVideos } = core.late.bindings;
  if (!spriteKit || !layerVideos) throw new Error("SpriteKit's video needs AVFoundation.");
  const { host, store } = spriteKit;
  const videos = new Map<number, Video>();
  const content = (self: number): SpriteContent => contentOf(store.of(self), "sprite");
  const elementOf = (layer: number): HTMLVideoElement | undefined => {
    const element = layerVideos(layer);
    return element && isVideo(element) ? element : undefined;
  };
  const takeSize = async (self: number, video: Video): Promise<void> => {
    if (videos.get(self) !== video) return;
    host.retain(self);
    try {
      const item = await host.object(video.player, "currentItem"),
        [width = 0, height = 0] = await host.floats(item, "presentationSize", [], PAIR);
      if (!width || !height) return;
      video.picture.showSize([width, height]);
      if (!video.sized) Object.assign(content(self), { width, height });
    } finally {
      await host.release(self);
    }
  };
  host.hostClass(CLASS, SkClass.Node);
  host.method(CLASS, false, "initWithAVPlayer:", async (self, args) => {
    const player = args(0) ? host.retain(args(0)) : 0,
      layer = await host.object(host.alloc(host.classNamed(LAYER)), "init"),
      picture = new VideoPicture(() => elementOf(layer), content(self)),
      video: Video = { player, layer, picture, sized: false, closing: new AbortController() };
    videos.set(self, video);
    await host.send(layer, "setPlayer:", [player]);
    const element = elementOf(layer);
    // Loading takes time, in which the app goes on with a node that has no size yet.
    if (element)
      whenSizeKnown(element, () => host.later(() => takeSize(self, video)), video.closing.signal);
    return self;
  });
  installSources(host);
  for (const selector of ["play", "pause"])
    host.method(CLASS, false, selector, async (self) => {
      const player = videos.get(self)?.player;
      if (player) await host.send(player, selector);
    });
  const properties = new Properties<[SpriteContent, Video | undefined]>(host, CLASS, (self) => [
    content(self),
    videos.get(self),
  ]);
  properties.floats(
    "size",
    PAIR,
    ([sprite]) => [sprite.width, sprite.height],
    ([sprite, video], [width = 0, height = 0]) => {
      Object.assign(sprite, { width, height });
      if (video) video.sized = true;
    },
  );
  properties.floats(
    "anchorPoint",
    PAIR,
    ([sprite]) => [sprite.anchorX, sprite.anchorY],
    ([sprite], [anchorX = 0, anchorY = 0]) => {
      Object.assign(sprite, { anchorX, anchorY });
    },
  );
  host.method(CLASS, false, "dealloc", async (self) => {
    const video = videos.get(self);
    videos.delete(self);
    video?.closing.abort();
    video?.picture.close();
    if (video) await host.release(video.layer);
    if (video?.player) await host.release(video.player);
    await host.deallocAs(SkClass.Node, self);
  });
  return {};
}
