import type { MovieMedia } from "../media/movie-state";
import type { Controllers } from "../gamecontroller/controllers";
import type { ScreenAwake } from "../uikit/application/screen-awake";
import type { TouchUIKit } from "../uikit/touch/touch";
import type { CoreFoundation } from "../foundation/corefoundation";
import type { foundation } from "../foundation/foundation";
import type { FileObjects } from "../foundation/foundation-files";
import type { RunLoopSources } from "../foundation/run-loop-sources";
import type { RunLoop } from "../foundation/runloop";
import type { moviePlayers } from "../media/movie";
import type { BaseEffects } from "../glkit/effect/base-effect";
import type { FilterNodes, SpriteKitParts } from "../spritekit/install";
import type { NibLoader } from "../uikit/nib/instantiate";
import type { GlInvoke } from "../../graphics/host-calls";
import type { DispatchService } from "./runtime-types";
import { initialized } from "./runtime-types";

export type ViewPainter = (canvas: CanvasRenderingContext2D) => Promise<void>;
export type FoundationObjects = ReturnType<typeof foundation>;
export type FoundationRunLoop = RunLoop;
export type MoviePlayers = ReturnType<typeof moviePlayers>;
/** Services created after the methods that call them, filled in as the runtime is assembled. */
export interface LateBindings {
  foundation?: FoundationObjects;
  input?: TouchUIKit;
  nibs?: NibLoader;
  files?: FileObjects;
  scheduler?: FoundationRunLoop;
  runLoopSources?: RunLoopSources;
  coreFoundation?: CoreFoundation;
  dispatch?: DispatchService;
  movies?: MoviePlayers;
  /** The video element an AVPlayerLayer shows, for the compositor to place. */
  layerVideos?: (layer: number) => HTMLElement | undefined;
  movieMedia?: MovieMedia;
  /** The canvas a view draws into by itself, set once an app uses such a view. */
  viewSurfaces?: (view: number) => HTMLElement | undefined;
  /** Draws a view that paints itself through a canvas, for the frameworks outside the main bundle. */
  viewPainters?: (view: number) => ViewPainter | undefined;
  graphics?: GlInvoke;
  /** What GLKit's effects outside the main bundle build on. */
  effects?: BaseEffects;
  /** SpriteKit once an app uses it. */
  spriteKit?: SpriteKitParts;
  /** Core Image once an app uses it, which gives SpriteKit its filters. */
  spriteFilters?: (parts: SpriteKitParts) => void;
  /** Core Image, for the filters of SpriteKit's effect nodes. */
  filterNodes?: FilterNodes;
  /** A class by its name, loading the framework that has it, or 0. */
  classNamed?: (name: string) => number | Promise<number>;
  /** Keeps the screen on for the app and for a player with a controller. */
  awake?: Pick<ScreenAwake, "controllerUsed">;
  /** Tells the app of a new acceleration and device orientation. */
  motion?: (active: boolean) => Promise<void> | undefined;
  /** The game controllers the main run loop reads. */
  controllers?: Pick<Controllers, "start" | "pump" | "pumpNested" | "close">;
}
export interface LateServices {
  readonly bindings: LateBindings;
  readonly foundation: () => FoundationObjects;
  readonly input: () => TouchUIKit;
  readonly nibs: () => NibLoader;
  readonly files: () => FileObjects;
  readonly scheduler: () => FoundationRunLoop;
  readonly runLoopSources: () => RunLoopSources;
  readonly dispatch: () => DispatchService;
  readonly movies: () => MoviePlayers;
  readonly graphics: () => GlInvoke;
}
export function lateServices(): LateServices {
  const bindings: LateBindings = {};
  return {
    bindings,
    foundation: () => initialized(bindings.foundation, "foundationObjects"),
    input: () => initialized(bindings.input, "input"),
    nibs: () => initialized(bindings.nibs, "nibs"),
    files: () => initialized(bindings.files, "fileObjects"),
    scheduler: () => initialized(bindings.scheduler, "scheduler"),
    runLoopSources: () => initialized(bindings.runLoopSources, "runLoopSources"),
    dispatch: () => initialized(bindings.dispatch, "dispatchService"),
    movies: () => initialized(bindings.movies, "movies"),
    graphics: () => initialized(bindings.graphics, "graphicsCalls"),
  };
}
/** The calls that attach the services the host page supplies after startup. */
export function attachments(bindings: LateBindings) {
  return {
    setDispatch: (dispatch: DispatchService) => {
      bindings.dispatch = dispatch;
    },
    attachGraphicsCalls: (invoke: GlInvoke) => {
      bindings.graphics = invoke;
    },
  };
}
