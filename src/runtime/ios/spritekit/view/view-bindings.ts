import { SkClass } from "../constants";
import { floatsMethod, pointArgument, Properties, type SkHost } from "../host";
import type { NodeGeometry } from "../nodes/geometry";
import { Matrix } from "../nodes/matrix";
import { contentOf } from "../nodes/node-state";
import type { NodeStore } from "../nodes/store";
import type { TextureMaker } from "../textures/bindings";
import type { FrameLinks } from "./frame-links";
import type { Presenter } from "./presenter";
import { mapPoint, sceneToView } from "./scene-space";
import type { TransitionStore } from "./transitions";
import type { ViewState } from "./view-state";
import type { Views } from "./views";

const CLASS = SkClass.View;
const POINT_WORDS = 2;

export interface ViewParts {
  readonly store: NodeStore;
  readonly views: Views;
  readonly presenter: Presenter;
  readonly links: FrameLinks;
  readonly transitions: TransitionStore;
  readonly geometry: NodeGeometry;
  readonly textures: TextureMaker;
}

function installFlags(host: SkHost, { views, links }: ViewParts): void {
  const properties = new Properties<ViewState>(host, CLASS, (self) => views.of(self));
  for (const [name, getter, field] of [
    ["ignoresSiblingOrder", "ignoresSiblingOrder", "ignoresSiblingOrder"],
    ["asynchronous", "isAsynchronous", "asynchronous"],
    ["disableDepthStencilBuffer", "disableDepthStencilBuffer", "noDepthStencil"],
    ["showsFPS", "showsFPS", "showsFps"],
    ["showsNodeCount", "showsNodeCount", "showsNodes"],
    ["showsDrawCount", "showsDrawCount", "showsDraws"],
  ] as const)
    properties.flag(
      name,
      (view) => view[field],
      (view, value) => {
        view[field] = value;
      },
      getter,
    );
  properties.flag(
    "paused",
    (view) => view.paused,
    (view, paused) => {
      view.paused = paused;
      view.last = undefined;
    },
    "isPaused",
  );
  properties.method("frameInterval", (self) => views.of(self).frameInterval);
  properties.method("setFrameInterval:", async (self, args) => {
    const view = views.of(self);
    view.frameInterval = Math.max(1, args(0) | 0);
    await links.retime(view);
  });
}

function installConversions(host: SkHost, { store, views, presenter }: ViewParts): void {
  const placement = (view: ViewState, scene: number): Matrix => {
    const node = store.of(scene);
    return sceneToView(node, contentOf(node, "scene"), presenter.extent(view));
  };
  const inverse = (matrix: Matrix) => new Matrix().invert(matrix);
  floatsMethod(host, CLASS, false, "convertPoint:fromScene:", (self, args) =>
    mapPoint(placement(views.of(self), args(POINT_WORDS)), pointArgument(args)),
  );
  floatsMethod(host, CLASS, false, "convertPoint:toScene:", (self, args) =>
    mapPoint(inverse(placement(views.of(self), args(POINT_WORDS))), pointArgument(args)),
  );
  const presenting = (scene: number): ViewState =>
    contentOf(store.of(scene), "scene").view ??
    host.invalid("The scene must be presented in a view to convert points");
  floatsMethod(host, SkClass.Scene, false, "convertPointToView:", (self, args) =>
    mapPoint(placement(presenting(self), self), pointArgument(args)),
  );
  floatsMethod(host, SkClass.Scene, false, "convertPointFromView:", (self, args) =>
    mapPoint(inverse(placement(presenting(self), self)), pointArgument(args)),
  );
}

/** SKView. */
export function installViews(host: SkHost, parts: ViewParts): void {
  const { store, views, presenter, transitions, geometry, textures } = parts;
  installFlags(host, parts);
  installConversions(host, parts);
  host.method(CLASS, false, "scene", (self) => views.of(self).scene?.pointer ?? 0);
  host.method(CLASS, false, "presentScene:", (self, args) =>
    presenter.present(views.of(self), store.optional(args(0)), undefined),
  );
  host.method(CLASS, false, "presentScene:transition:", (self, args) =>
    presenter.present(
      views.of(self),
      store.optional(args(0)),
      args(1) ? transitions.of(args(1)) : undefined,
    ),
  );
  host.method(CLASS, false, "textureFromNode:", async (self, args) => {
    const surface = views.surface(views.of(self));
    if (!surface) throw new Error("textureFromNode: needs a page to draw in");
    const node = store.of(args(0)),
      box = geometry.accumulatedFrame(node);
    if (box[POINT_WORDS] <= 0) return 0;
    await host.core.late.bindings.filterNodes?.([node], surface);
    const pixels = await surface.capture(node, box);
    return textures.of(pixels, host.core.late.input().screenScale);
  });
  host.method(CLASS, false, "dealloc", async (self) => {
    const view = views.peek(self);
    if (view) await presenter.close(view);
    views.forget(self);
    await host.deallocAs("UIView", self);
  });
}
