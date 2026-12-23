import { inOrder, type Pump } from "../../runtime/in-order";
import { launchMainStoryboard } from "../storyboard/launch";
import { callImplementation } from "../../objc/registrars";
import { TALL_SCREEN } from "../screen";
import { installCollections, createCollections, type Collections } from "./collections";
import { createViewKit } from "./kit";
import { createGeometry } from "./geometry";
import { createHelpers } from "./helpers";
import { ViewAppearance } from "./appearance";
import type { PointLike } from "./view-data";
import { Appearances } from "../view/appearance-proxy";
import { installGestures } from "../gesture/bindings";
import type { UIImages } from "../image/uikit-images";
import { installImages } from "./images";
import { describeScene } from "./scene";
import type { Fonts } from "../fonts";
import { createServices, createTouchState, classPointer, NO_ARGUMENTS } from "./context";
import type { ControllerTree } from "../navigation/host";
import type { TouchBase, TouchContext, TouchParams, UiContext } from "./context";
import { installConversions } from "./conversions";
import {
  installApplicationMethods,
  installControllerViews,
  installResponders,
  installWindowControllers,
} from "./controllers";
import { installFirstResponder } from "./responders";
import { createDispatcher } from "./dispatch";
import { installFieldWidgets } from "./fields";
import { installLayers } from "./layers";
import { installHitTesting } from "./hit-testing";
import { createPointerEvents } from "./pointer-events";
import { installUiColors } from "./ui-colors";
import { createControlHost, createUiHost } from "./ui-host";
import { createLayout, createViewDeallocation, installViewMethods } from "./views";
import { installScreenModes } from "../screen/modes";
import { installViewExtras } from "../view-extras";
import { installInteractionExtras } from "../interaction";
import { installApplicationExtras } from "../application/extras";
import { installBarExtras } from "../bar-extras";
import { installControllerExtras } from "../controller";
import { installEvents } from "../events";
import { installWindowKeys } from "../window-keys";
import { touchStoredValues } from "../stored-values";
import { installControlWidgets, installPrimaryWidgets } from "./widgets";
import { withAnimation } from "./animation-scope";

const BASE_CLASSES = [
  ["UIScreen", "NSObject"],
  ["UIView", "UIResponder"],
  ["UIWindow", "UIView"],
  ["UIViewController", "UIResponder"],
  ["UITouch", "NSObject"],
  ["UIEvent", "NSObject"],
  ["NSSet", "NSObject"],
  ["NSArray", "NSObject"],
  ["NSMutableArray", "NSArray"],
  ["NSMutableSet", "NSSet"],
] as const;

function createBase(params: TouchParams): TouchBase {
  return {
    ...params,
    phoneScreen: params.screen ?? TALL_SCREEN,
    glPresented: params.glPresented ?? (() => true),
    state: createTouchState(),
    services: createServices(),
  };
}

function createContext(base: TouchBase): TouchContext {
  const kit = createViewKit(base);
  const geo = createGeometry(base, kit);
  return { ...base, kit, geo, collections: createCollections(base) };
}

function createUiContext(ctx: TouchContext): UiContext {
  const helpers = createHelpers(ctx);
  const dealloc = ctx.lookup(classPointer(ctx.names, "NSObject"), "dealloc");
  const stored = touchStoredValues(ctx);
  const deallocObject = async (self: number): Promise<void> => {
    if (ctx.state.firstResponder === self) ctx.state.firstResponder = 0;
    await stored.dispose(self);
    await callImplementation(dealloc, self, NO_ARGUMENTS);
  };
  const deallocateView = createViewDeallocation(ctx, deallocObject);
  return { ...ctx, helpers, stored, deallocObject, deallocateView };
}

export interface TouchUIKit {
  readonly images: UIImages;
  readonly colors: ReturnType<UiContext["services"]["uiColors"]["get"]>;
  readonly screenScale: number;
  readonly fonts: Fonts;
  /** The fonts, styles and attributed strings of UIKit text. */
  readonly text: ReturnType<UiContext["services"]["textViews"]["get"]>["text"];
  readonly webViews: ReturnType<UiContext["services"]["webViews"]["get"]>;
  readonly drawableGeometry: TouchContext["geo"]["drawableGeometry"];
  /** A point of a view in the coordinates of its window. */
  readonly toWindow: (point: PointLike, view: number) => PointLike;
  readonly snapshot: () => unknown;
  readonly scene: (className: (pointer: number) => string) => ReturnType<typeof describeScene>;
  readonly connect: () => void;
  readonly disconnect: () => void;
  readonly withAnimation: <T>(
    seconds: number,
    delay: number,
    options: number,
    changes: () => Promise<T>,
  ) => Promise<T>;
  readonly close: () => void;
  readonly pumpAlerts: () => Promise<void> | undefined;
  readonly hasAlerts: () => boolean;
  readonly pump: () => Promise<void> | undefined;
  /** Commits what the current thread changed on layers outside any transaction. */
  readonly commitChanges: () => Promise<void> | undefined;
  readonly cancelTouches: () => Promise<void>;
  readonly hasWindow: () => boolean;
  readonly controllerTree: ControllerTree;
  readonly launchStoryboard: (application: number) => Promise<void>;
  readonly items: (pointer: number) => number[];
  readonly shareItems: Collections["share"];
  readonly array: (items: number[], mutable?: boolean) => number;
}

function closeServices({ services }: UiContext): void {
  services.imageViews.get().close();
  services.textViews.get().close();
  services.pickerViews.get().close();
  services.scrollers.get().close();
  services.textFields.get().close();
  services.webViews.get().close();
  services.alerts.get().close();
  services.actionSheets.get().close();
}

const collectionAccess = (
  collections: TouchContext["collections"],
): Pick<TouchUIKit, "items" | "shareItems" | "array"> => ({
  items: collections.items,
  shareItems: collections.share,
  array: (items, mutable) => collections.collection(mutable ? "NSMutableArray" : "NSArray", items),
});

export function touchUIKit(params: TouchParams): TouchUIKit {
  const base = createBase(params);
  for (const [name, parent] of BASE_CLASSES) base.hostClass(name, parent);
  const touch = createContext(base);
  installImages(touch);
  const ctx = createUiContext(touch);
  const { method, state, services, collections } = ctx;
  method("UIView", false, "dealloc", ctx.deallocateView);
  services.gestures.set(installGestures(ctx));
  services.appearance.set(new ViewAppearance(ctx));
  services.appearances.set(new Appearances(ctx));
  const uiHost = createUiHost(ctx);
  installPrimaryWidgets(ctx, uiHost);
  const controlHost = createControlHost(ctx, uiHost);
  installControlWidgets(ctx, uiHost, controlHost);
  installFieldWidgets(ctx, uiHost, controlHost);
  installLayers(ctx, uiHost);
  const layout = createLayout(ctx);
  installViewMethods(ctx, layout);
  installScreenModes(ctx);
  installViewExtras(ctx);
  installInteractionExtras(ctx);
  installUiColors(ctx, uiHost);
  installApplicationMethods(ctx);
  installControllerViews(ctx);
  installWindowControllers(ctx);
  installResponders(ctx);
  installFirstResponder(ctx);
  installConversions(ctx);
  installEvents(ctx);
  installWindowKeys(ctx);
  installApplicationExtras(ctx);
  installControllerExtras(ctx);
  installBarExtras(ctx);
  services.appearances.get().install();
  installCollections(ctx, collections);
  const { connect, disconnect } = createPointerEvents(ctx);
  const { pump, cancelTouches } = createDispatcher(ctx, installHitTesting(ctx), layout);
  const alerts: readonly Pump[] = [
    () => services.alerts.get().pump(),
    () => services.actionSheets.get().pump(),
  ];
  const scene = (className: (pointer: number) => string) => describeScene(ctx, className);
  return {
    images: services.imageViews.get(),
    colors: services.uiColors.get(),
    screenScale: ctx.phoneScreen.scale,
    fonts: services.textViews.get().text.fonts,
    text: services.textViews.get().text,
    webViews: services.webViews.get(),
    drawableGeometry: ctx.geo.drawableGeometry,
    controllerTree: services.controllerTree.get(),
    toWindow: (point, view) => ctx.geo.convertPoint(point, view, 0),
    snapshot: () => ({
      ...state.inputMetrics.snapshot(),
      queued: state.queue.length,
      coalesced: state.queue.coalesced,
      scene: scene(ctx.className),
    }),
    ...{ scene, connect, disconnect },
    withAnimation: (seconds, delay, options, changes) =>
      withAnimation(services.animationGroups.get(), seconds, delay, options, changes),
    close: () => {
      disconnect();
      closeServices(ctx);
    },
    pumpAlerts: () => inOrder(alerts),
    hasAlerts: () => services.alerts.get().pending() || services.actionSheets.get().pending(),
    // A window can become key after launch, such as from an orientation notification.
    pump: () => {
      connect();
      return pump();
    },
    commitChanges: () => services.transactions.get().flush(),
    cancelTouches,
    hasWindow: () => !!state.window,
    launchStoryboard: (application) => launchMainStoryboard(ctx, application),
    ...collectionAccess(collections),
  };
}
