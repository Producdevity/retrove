import type { ObjcCore } from "../objc/core";
import type { ServiceHost } from "../services/host";
import { ActionObjects } from "./actions/action-objects";
import { installActions } from "./actions/bindings";
import { actionEnvironment } from "./actions/environment";
import { ActionScheduler } from "./actions/scheduler";
import { Sounds } from "./actions/sounds";
import { installActionCoding } from "./archiving/actions";
import { NodeCoding } from "./archiving/nodes";
import { installPhysicsCoding } from "./archiving/physics";
import { installTextureCoding } from "./archiving/textures";
import { SkClass } from "./constants";
import { spriteKitHost, type SkHost } from "./host";
import { installNode, NodeFinder } from "./nodes/bindings";
import { NodeGeometry } from "./nodes/geometry";
import { installGroups } from "./nodes/group-bindings";
import { installLabels } from "./nodes/label-bindings";
import { contentOf, type NodeState } from "./nodes/node-state";
import { installShapes } from "./nodes/shape-bindings";
import { installSprites, Sprites } from "./nodes/sprite-bindings";
import { NodeStore } from "./nodes/store";
import { installEmitters } from "./particles/bindings";
import { Emitters } from "./particles/emitters";
import { KeyframeStore } from "./particles/keyframe-bindings";
import { installBodies } from "./physics/body-bindings";
import { installJoints, JOINT_CLASSES } from "./physics/joint-bindings";
import { installWorlds } from "./physics/world-bindings";
import { Physics } from "./physics/worlds";
import { Rasterizer } from "./render/rasters";
import type { ViewSurface } from "./render/surface";
import { installTextureAtlases } from "./textures/atlas-bindings";
import { installTextures, TextureMaker } from "./textures/bindings";
import { installVideoNodes } from "./video/video-nodes";
import { TextureLibrary } from "./textures/library";
import { TextureStore } from "./textures/store";
import { FrameLinks } from "./view/frame-links";
import { Presenter } from "./view/presenter";
import { installScenes } from "./view/scene-bindings";
import type { Extent } from "./view/scene-space";
import { NodeTouches } from "./view/touches";
import { TransitionStore } from "./view/transitions";
import { installViews } from "./view/view-bindings";
import { Views } from "./view/views";

const CLASSES: readonly (readonly [string, string])[] = [
  [SkClass.Node, "UIResponder"],
  [SkClass.Effect, SkClass.Node],
  [SkClass.Scene, SkClass.Effect],
  [SkClass.Sprite, SkClass.Node],
  [SkClass.Label, SkClass.Node],
  [SkClass.Shape, SkClass.Node],
  [SkClass.Crop, SkClass.Node],
  [SkClass.Emitter, SkClass.Node],
  [SkClass.Keyframes, "NSObject"],
  [SkClass.Action, "NSObject"],
  [SkClass.Texture, "NSObject"],
  [SkClass.Atlas, "NSObject"],
  [SkClass.Transition, "NSObject"],
  [SkClass.View, "UIView"],
  [SkClass.Body, "NSObject"],
  [SkClass.World, "NSObject"],
  [SkClass.Contact, "NSObject"],
  [SkClass.Joint, "NSObject"],
  ...JOINT_CLASSES,
];

/** Drops what the content of a deallocated node retained. */
async function releaseContent(host: SkHost, node: NodeState, emitters: Emitters): Promise<void> {
  const { content } = node;
  switch (content?.kind) {
    case "sprite":
      if (content.texture) await host.release(content.texture);
      break;
    case "label":
      content.raster?.pixels.dispose();
      break;
    case "shape":
      content.raster?.pixels.dispose();
      if (content.path) await host.graphics().release(content.path);
      break;
    case "emitter": {
      await emitters.remove(node);
      const sequences = Object.values(content.sequences).map(({ pointer }) => pointer);
      for (const object of [content.texture, content.action, ...sequences])
        if (object) await host.release(object);
      break;
    }
    case "crop":
      if (content.mask) await host.release(content.mask.pointer);
      break;
  }
}

/** What Core Image builds the filters of SpriteKit on. */
export interface SpriteKitParts {
  readonly host: SkHost;
  readonly store: NodeStore;
  readonly geometry: NodeGeometry;
  readonly textures: TextureStore;
  readonly maker: TextureMaker;
  readonly transitions: TransitionStore;
}
/**
 * Applies the filters of effect nodes below `roots`. With the extent of a view only what the view
 * can show is filtered.
 */
export type FilterNodes = (
  roots: readonly NodeState[],
  surface: ViewSurface,
  extent?: Extent,
) => Promise<void>;

/** SpriteKit as iOS 7.1 has it; Core Image adds the filters. */
export function installSpriteKit(core: ObjcCore, service: ServiceHost): void {
  const host = spriteKitHost(core, service);
  for (const [name, parent] of CLASSES) host.hostClass(name, parent);
  const store = new NodeStore(host),
    library = new TextureLibrary(host),
    textures = new TextureStore(host, library),
    maker = new TextureMaker(host, textures),
    sprites = new Sprites(host, textures),
    finder = new NodeFinder(host),
    actions = new ActionObjects(host);
  const input = () => core.late.input();
  const rasterizer = new Rasterizer(core.options.mediaHost?.ownerDocument, input().screenScale);
  const geometry = new NodeGeometry((node) => rasterizer.labelBox(contentOf(node, "label")));
  const scheduler: ActionScheduler = new ActionScheduler(
    host,
    actionEnvironment(host, finder, sprites, new Sounds(host), () => scheduler),
  );
  installTextures(host, textures, maker);
  installTextureAtlases(host, library, maker);
  const emitters = new Emitters(host, store, actions, scheduler),
    keyframes = new KeyframeStore(host);
  store.created = (node) => {
    if (node.content?.kind === "emitter") emitters.add(node);
  };
  keyframes.install();
  installEmitters(host, store, textures, keyframes, emitters);
  const physics = new Physics(host);
  installNode(host, store, finder, geometry, scheduler, async (node) => {
    await physics.release(node);
    await releaseContent(host, node, emitters);
  });
  installBodies(host, store, physics);
  installJoints(host, physics);
  installWorlds(host, store, physics);
  installActions(host, store, actions, scheduler);
  installSprites(host, store, sprites, textures, maker);
  installLabels(host, store, () => input().fonts);
  installShapes(host, store);
  installGroups(host, store);
  installVideoNodes(host, store, (layer) => core.late.bindings.layerVideos?.(layer));
  new NodeCoding(host, store, sprites, physics).install();
  installPhysicsCoding(host, physics);
  installTextureCoding(host, textures);
  installActionCoding(host, actions);

  const views = new Views(host, rasterizer),
    links = new FrameLinks(host),
    transitions = new TransitionStore(host);
  const presenter: Presenter = new Presenter(
    host,
    links,
    async (scene, seconds) => {
      await scheduler.evaluate(scene, seconds);
      await emitters.advanceAll(scene, seconds);
    },
    (scene, seconds) => physics.simulate(scene, seconds),
    (view) => views.render(view, presenter.extent(view)),
  );
  links.install((view) => presenter.frame(views.of(view)));
  transitions.install();
  installScenes(host, store, presenter);
  installViews(host, {
    store,
    views,
    presenter,
    links,
    transitions,
    geometry,
    textures: maker,
  });
  new NodeTouches(host, store, views, presenter, geometry).install();
  const parts = { host, store, geometry, textures, maker, transitions };
  core.late.bindings.spriteKit = parts;
  core.late.bindings.spriteFilters?.(parts);
}
