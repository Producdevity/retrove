import type { Storyboards } from "../storyboard/storyboards";
import type { NibLoader } from "../nib/instantiate";
import type { CoreGraphics } from "../../../graphics/core-graphics/coregraphics";
import type { Diagnostic, IpaArchive } from "../../package/ipa";
import type { GuestArguments, HostResult } from "../../objc/host";
import type { HostRegistrar, Implementation, StructureRegistrar } from "../../objc/registrars";
import { Late } from "../../late";
import type { CellStates } from "../layers";
import type { ScreenSize } from "../screen";
import type { installAnimationGroups } from "../animation/groups";
import type { installBasicAnimations } from "../animation/basic";
import type { installTransactions } from "../animation/transactions";
import type { installAlerts } from "../alerts/bindings";
import type { installLabels } from "../label-host";
import type { installPickers } from "../picker/bindings";
import type { installControls } from "../control-host";
import type { installToolbars } from "../toolbar/bindings";
import type { installPageControls } from "../page-control/bindings";
import type { installSegmentedControls } from "../segmented-control/bindings";
import type { installSwitches } from "../switch";
import type { installProgressViews } from "../progress-view";
import type { installValueControls } from "../value-control";
import type { WebViews } from "../web-view";
import type { installTextFields } from "../text-field/bindings";
import type { installScrollViews } from "../scroll/bindings";
import type { installTables } from "../table/bindings";
import type { installColors } from "../colors";
import type { installControllerNibs } from "../nib/controllers";
import type { ControllerTree } from "../navigation/host";
import type { ViewAppearance } from "./appearance";
import type { Appearances } from "../view/appearance-proxy";
import type { GuestHeap } from "../../libc/guest-imports";
import type { StoredValues } from "../stored-values";
import type { Gestures } from "../gesture/gestures";
import type { UIImages } from "../image/uikit-images";
import type { ViewKit } from "./kit";
import type { Geometry } from "./geometry";
import type { Collections } from "./collections";
import type { UiHelpers } from "./helpers";
import { InputMetrics } from "../../../diagnostics/input-metrics";
import type { AutoLayout } from "../autolayout/engine";
import type { PointerSample } from "./pointer-queue";
import { PointerQueue } from "./pointer-queue";
import type { LinkedText } from "../../objc/string-objects";
import type { PointLike, ViewData } from "./view-data";

export interface TouchParams {
  screen?: ScreenSize | undefined;
  hostClass: (name: string, parent: string, size?: number) => number;
  method: HostRegistrar & StructureRegistrar;
  names: Map<string, number>;
  alloc: (classPointer: number) => number;
  destroy: (pointer: number) => void;
  autorelease: (pointer: number) => number;
  retain: (pointer: number) => number;
  releaseFromHost: (pointer: number) => Promise<void>;
  send: (
    self: number,
    selector: string,
    args?: number[],
    optional?: boolean,
  ) => Promise<HostResult>;
  lookup: (classPointer: number, selector: string) => Implementation;
  selector: (name: string) => number;
  selectorName: (pointer: number) => string;
  className: (pointer: number) => string;
  nameOfClass: (cls: number) => string;
  heap: Pick<GuestHeap, "zero" | "free">;
  read: (address: number) => number;
  write: (address: number, value: number) => void;
  readBytes: (address: number, size: number) => Uint8Array;
  graphics: () => { canvas: HTMLCanvasElement | OffscreenCanvas };
  signal?: AbortSignal | undefined;
  text: (pointer: number) => string;
  string: (value: string) => number;
  linkedText: LinkedText;
  ipa: Pick<IpaArchive, "info" | "bundlePath" | "has" | "read">;
  mediaHost?: HTMLElement | undefined;
  getCoreGraphics: () => CoreGraphics | undefined;
  getOrientation: () => number;
  diagnostic?: Diagnostic | undefined;
  nibs: () => Pick<NibLoader, "named" | "file" | "load" | "path" | "storyboard">;
  readFile: (path: string) => Promise<Uint8Array | undefined>;
  currentThread?: (() => number) | undefined;
  onThreadExit?: ((listener: (thread: number) => Promise<void>) => void) | undefined;
  /** Sends a message whose result is a structure and returns that structure's words. */
  sendStructure: (
    self: number,
    selector: string,
    args: number[],
    words: number,
  ) => Promise<number[]>;
  /** Calls a guest block with its arguments after the block pointer. */
  callBlock: (block: number, args: number[]) => Promise<unknown>;
  /** Moves a block to the heap so it outlives the call that received it. */
  copyBlock: (block: number) => Promise<number>;
  releaseBlock: (block: number) => Promise<void>;
  /** Lends `count` zeroed guest words to `use`. */
  withWords: <T>(count: number, use: (address: number) => Promise<T>) => Promise<T>;
  /** A class by its name, loading the framework that has it, or 0. */
  loadClass: (name: string) => number | Promise<number>;
  movieVideo?: ((view: number) => HTMLElement | null | undefined) | undefined;
  viewSurface?: ((view: number) => HTMLElement | undefined) | undefined;
  viewPainter?:
    | ((view: number) => ((canvas: CanvasRenderingContext2D) => Promise<void>) | undefined)
    | undefined;
  glPresented?: (() => boolean) | undefined;
  onUIKitFrame?: (() => void) | undefined;
}

export const NO_ARGUMENTS: GuestArguments = () => 0;

export function classPointer(names: ReadonlyMap<string, number>, name: string): number {
  const pointer = names.get(name);
  if (!pointer) throw new Error(`Unknown UIKit class ${name}`);
  return pointer;
}

export interface TouchRecord {
  ptr: number;
  window: number;
  target: number;
  taps: number;
  point: PointLike;
  down: PointerSample;
  deferred: boolean;
  /** A recognizer took the touch, so its view no longer receives it. */
  claimed?: boolean;
  phase: number;
  /** Its last sample is being handled. */
  ending: boolean;
  previous: PointLike;
  time: number;
  /** The gesture recognizers that received the touch when it began. */
  recognizers: readonly number[];
  pan?: boolean;
  panView?: number;
}
export interface TapRecord {
  target: number;
  taps: number;
  time: number;
  point: PointLike;
}
/** A touch event on its way to the view that was hit, while sendEvent: carries it there. */
export interface Delivery {
  readonly window: number;
  readonly target: number;
  readonly selector: string;
  /** The NSSet of touches that changed. */
  readonly changed: number;
}
export interface TouchState {
  readonly deliveries: Map<number, Delivery>;
  readonly views: Map<number, ViewData>;
  readonly controllerViews: Map<number, number>;
  readonly touches: Map<number, TouchRecord>;
  readonly collections: Map<number, number[]>;
  readonly eventTouches: Map<number, number>;
  readonly active: Map<number, TouchRecord>;
  readonly queue: PointerQueue;
  readonly inputMetrics: InputMetrics;
  readonly ignoredPointers: Set<number>;
  window: number;
  firstResponder: number;
  screen: number;
  canvas: HTMLCanvasElement | null | undefined;
  events: AbortController | undefined;
  previousTap: TapRecord | undefined;
  ignoring: number;
}
export function createTouchState(): TouchState {
  return {
    deliveries: new Map(),
    views: new Map(),
    controllerViews: new Map(),
    touches: new Map(),
    collections: new Map(),
    eventTouches: new Map(),
    active: new Map(),
    queue: new PointerQueue(),
    inputMetrics: new InputMetrics(),
    ignoredPointers: new Set(),
    window: 0,
    firstResponder: 0,
    screen: 0,
    canvas: undefined,
    events: undefined,
    previousTap: undefined,
    ignoring: 0,
  };
}

export interface Services {
  cellStates: Late<CellStates>;
  animationGroups: Late<ReturnType<typeof installAnimationGroups>>;
  basicAnimations: Late<ReturnType<typeof installBasicAnimations>>;
  transactions: Late<ReturnType<typeof installTransactions>>;
  alerts: Late<ReturnType<typeof installAlerts>>;
  actionSheets: Late<ReturnType<typeof installAlerts>>;
  textViews: Late<ReturnType<typeof installLabels>>;
  pickerViews: Late<ReturnType<typeof installPickers>>;
  controls: Late<ReturnType<typeof installControls>>;
  toolbars: Late<ReturnType<typeof installToolbars>>;
  pageControls: Late<ReturnType<typeof installPageControls>>;
  segmentedControls: Late<ReturnType<typeof installSegmentedControls>>;
  switches: Late<ReturnType<typeof installSwitches>>;
  progressViews: Late<ReturnType<typeof installProgressViews>>;
  valueControls: Late<ReturnType<typeof installValueControls>>;
  webViews: Late<WebViews>;
  textFields: Late<ReturnType<typeof installTextFields>>;
  scrollers: Late<ReturnType<typeof installScrollViews>>;
  tables: Late<ReturnType<typeof installTables>>;
  uiColors: Late<ReturnType<typeof installColors>>;
  imageViews: Late<UIImages>;
  gestures: Late<Gestures>;
  controllerNibs: Late<ReturnType<typeof installControllerNibs>>;
  controllerTree: Late<ControllerTree>;
  appearance: Late<ViewAppearance>;
  appearances: Late<Appearances>;
  autoLayout: Late<AutoLayout>;
  storyboards: Late<Storyboards>;
}
export function createServices(): Services {
  return {
    cellStates: new Late("UIKit emitter cells"),
    animationGroups: new Late("UIKit animation groups"),
    basicAnimations: new Late("UIKit basic animations"),
    transactions: new Late("UIKit transactions"),
    alerts: new Late("UIKit alerts"),
    actionSheets: new Late("UIKit action sheets"),
    textViews: new Late("UIKit labels"),
    pickerViews: new Late("UIKit pickers"),
    controls: new Late("UIKit controls"),
    toolbars: new Late("UIKit toolbars"),
    pageControls: new Late("UIKit page controls"),
    segmentedControls: new Late("UIKit segmented controls"),
    switches: new Late("UIKit switches"),
    progressViews: new Late("UIKit progress views"),
    valueControls: new Late("UIKit sliders and steppers"),
    webViews: new Late("UIKit web views"),
    textFields: new Late("UIKit text fields"),
    scrollers: new Late("UIKit scroll views"),
    tables: new Late("UIKit tables"),
    uiColors: new Late("UIKit colors"),
    imageViews: new Late("UIKit images"),
    gestures: new Late("UIKit gesture recognizers"),
    controllerNibs: new Late("UIKit controller nibs"),
    controllerTree: new Late("UIKit controller tree"),
    appearance: new Late("UIKit view appearance"),
    appearances: new Late("UIAppearance"),
    autoLayout: new Late("UIKit Auto Layout"),
    storyboards: new Late("UIKit storyboards"),
  };
}
export interface TouchBase extends TouchParams {
  readonly glPresented: () => boolean;
  readonly phoneScreen: ScreenSize;
  readonly state: TouchState;
  readonly services: Services;
}
export interface TouchContext extends TouchBase {
  readonly kit: ViewKit;
  readonly geo: Geometry;
  readonly collections: Collections;
}
export interface UiContext extends TouchContext {
  readonly helpers: UiHelpers;
  /** Properties of views, controllers and screens that only remember what the app set. */
  readonly stored: StoredValues;
  readonly deallocObject: (self: number) => Promise<void>;
  readonly deallocateView: (self: number) => Promise<void>;
}
