import { SkClass } from "../constants";
import { float, Properties, type SkHost } from "../host";
import { contentOf, type SceneContent } from "../nodes/node-state";
import type { NodeStore } from "../nodes/store";
import type { Presenter } from "./presenter";

const CLASS = SkClass.Scene;
const SIZE_WORDS = 2;
/** Callbacks for subclasses, which do nothing by themselves. */
const CALLBACKS = [
  "didMoveToView:",
  "willMoveFromView:",
  "didChangeSize:",
  "update:",
  "didEvaluateActions",
  "didSimulatePhysics",
];

/** SKScene. */
export function installScenes(host: SkHost, store: NodeStore, presenter: Presenter): void {
  const sceneOf = (self: number) => contentOf(store.of(self), "scene");
  for (const selector of CALLBACKS) host.method(CLASS, false, selector, () => undefined);
  host.method(CLASS, true, "sceneWithSize:", async (self, args) =>
    host.autorelease(await host.object(host.alloc(self), "initWithSize:", [args(0), args(1)])),
  );
  host.method(CLASS, false, "initWithSize:", async (self, args) => {
    await presenter.resize(store.of(self), { width: float(args, 0), height: float(args, 1) });
    return self;
  });
  host.method(CLASS, false, "view", (self) => sceneOf(self).view?.pointer ?? 0);
  const properties = new Properties<SceneContent>(host, CLASS, sceneOf);
  properties.floats(
    "anchorPoint",
    SIZE_WORDS,
    (scene) => [scene.anchorX, scene.anchorY],
    (scene, [x = 0, y = 0]) => {
      scene.anchorX = x;
      scene.anchorY = y;
    },
  );
  properties.floats(
    "size",
    SIZE_WORDS,
    (scene) => [scene.width, scene.height],
    () => undefined,
  );
  host.method(CLASS, false, "setSize:", (self, args) =>
    presenter.resize(store.of(self), { width: float(args, 0), height: float(args, 1) }),
  );
  properties.integer(
    "scaleMode",
    (scene) => scene.scaleMode,
    (scene, mode) => {
      scene.scaleMode = mode;
    },
  );
  properties.color(
    "backgroundColor",
    (scene) => scene.background,
    (scene, color) => {
      scene.background = color;
    },
  );
}
