import type { SourceTimers } from "../threads/source-timers";
import type { Eventually } from "../libc/files/eventually";
import type { ApplicationClosing } from "../uikit/application/closing";
import type { GuestCPU } from "../../cpu/cpu";
import type { Drawable, DrawableGeometry } from "../../graphics/drawable";
import type { GraphicsContext } from "../../graphics/gl-parameters";
import type { FileSystemServices } from "../foundation/files/types";
import type { Diagnostic } from "../package/ipa";
import type { SessionControl } from "../../audio/units/session-control";
import type { Heap } from "../../memory/guest-memory";
import type { SharedDatabases } from "../../sqlite/shared/databases";
import type { QueueTurn } from "../threads/dispatch-turns";
import type { GuestArguments, HostMethod, HostResult, StructureMethod } from "./host";

export type ObjcMethod = HostMethod | StructureMethod;
/** A guest IMP address or a host implementation. */
export type MethodValue = number | ObjcMethod;
export type MethodTable = Map<string, MethodValue>;
/** The methods a class defines itself, and their type encodings: a C string of the image, or a text. */
export interface OwnMethods {
  readonly methods: MethodTable;
  readonly types: Map<string, number | string>;
}
export interface ClassRecord extends OwnMethods {
  readonly name: string;
  readonly pointer: number;
  readonly isMeta: boolean;
  /** The class object a metaclass belongs to; the class itself otherwise. */
  readonly owner: number;
  readonly size: number;
  /** Framework classes the app links but Retrove does not implement are unsupported. */
  readonly supported: boolean;
}
export type ObjcHeap = Pick<Heap, "alloc" | "free" | "zero" | "string" | "live">;
export interface GuestCall {
  (entry: number, args: number[]): Promise<number>;
  (entry: number, args: number[], wide: boolean): Promise<number | bigint>;
}
/** Drops what the host keeps for a guest thread that ends. */
export type ThreadExitListener = (thread: number) => Promise<void> | void;
export interface GuestThreads {
  readonly funcs: { _pthread_self(): number };
  readonly remote?: unknown;
  readonly onExit?: (listener: ThreadExitListener) => void;
  readonly idle: <T>(work: Promise<T>, served?: () => void) => Promise<T>;
  readonly wakesAt: () => number;
  readonly spawnDetached: (entry: number, args: number[], exited: () => Promise<void>) => number;
  readonly running?: () => boolean;
}
export interface HostBinding {
  readonly name: string;
  readonly library?: string;
}
/** Gives a host implementation a guest-callable address. */
export type HostGate = (
  binding: HostBinding,
  implementation: (args: GuestArguments) => unknown,
) => number;
export interface ObjcExceptionRuntime {
  readonly objcType: (name: string, classPointer: number) => number;
  readonly throwObjC: (
    exception: number,
    uncaught: () => Promise<void>,
  ) => HostResult | Promise<HostResult>;
}
export interface DispatchService {
  readonly copy: (block: number) => Promise<number>;
  readonly release: (block: number) => Promise<void>;
  readonly hasPendingMain?: () => boolean;
  /** Runs the blocks of the main queue; true when there was one. */
  readonly pollMain?: () => Eventually<boolean>;
  /** Whether a delayed block or a source of any queue is due, and queues those that are. */
  readonly hasDelayed?: () => boolean;
  readonly pollDelayed?: () => Promise<void> | undefined;
  /** Runs a block with arguments on a dispatch queue, or the main queue for 0, then `done`. */
  readonly enqueue: (
    queue: number,
    block: number,
    args: readonly number[],
    done?: () => Promise<void>,
  ) => Promise<void>;
  /** Runs a block as iOS runs most completion blocks: on a queue that is not the main one. */
  readonly enqueueGlobal: (
    block: number,
    args: readonly number[],
    done?: () => Promise<void>,
  ) => Promise<void>;
  /** Runs the guest function `fn(...args)` on a dispatch queue, or the main queue for 0. */
  readonly enqueueFunction: (queue: number, fn: number, args: readonly number[]) => void;
  /** Makes a serial queue, which the caller owns. */
  readonly createQueue: (label: string) => number;
  /** Asks for a queue, or the main queue for 0, on the calling thread; none if it cannot run there. */
  readonly turn: (queue: number) => QueueTurn | undefined;
  /** The queue whose block the calling thread runs. */
  readonly currentQueue: () => number;
  /** Keeps a queue alive while a host object delivers to it. */
  readonly retainQueue: (queue: number) => void;
  readonly releaseQueue: (queue: number) => Promise<void>;
  readonly sourceTimers?: SourceTimers;
}
export type LifecycleListener = (phase: string, details?: Record<string, unknown>) => void;
export interface ObjcOptions {
  onPresent?: (presented: number, duration: number) => void;
  onLifecycle?: LifecycleListener;
  diagnostic?: Diagnostic;
  glPresented?: () => boolean;
  onUIKitFrame?: () => void;
  mediaHost?: HTMLElement;
  closing?: ApplicationClosing;
  needsMovieResume?: (needed: boolean) => void;
  threads?: GuestThreads;
  sys?: FileSystemServices;
  databases?: SharedDatabases;
  audio?: { readonly session: SessionControl };
  audioOutput?: () => AudioContext | null;
  hostGate?: HostGate;
  cxx?: ObjcExceptionRuntime;
  drawable?: (geometry: DrawableGeometry) => Drawable;
}
/** The options with the defaults the runtime applies when a caller leaves them out. */
export type ResolvedOptions = Omit<ObjcOptions, "drawable"> &
  Required<Pick<ObjcOptions, "onPresent" | "onLifecycle" | "diagnostic" | "audioOutput">>;
/** Host frame time the run loop hands back to other guest work, and whether it must yield now. */
export type ServiceSlice = (milliseconds: number, yieldNow: boolean) => Promise<void> | undefined;
/** The page canvas UIKit lays out over once a graphics worker owns its WebGL context. */
export interface WorkerCanvas {
  readonly canvas: HTMLCanvasElement;
  readonly worker: true;
}
/** The WebGL context of the page canvas UIKit lays out over, or only that canvas. */
export type PageGraphics = GraphicsContext | WorkerCanvas;
/** The page's WebGL context; a worker canvas has none here, so its drawables are remote. */
export function pageContext(graphics: PageGraphics): GraphicsContext {
  if ("worker" in graphics) throw new Error("The WebGL context belongs to a graphics worker.");
  return graphics;
}
/** The page the runtime draws into and the signal that stops the application. */
export interface ObjcPlatform {
  readonly graphics: () => PageGraphics;
  readonly signal: AbortSignal | undefined;
  readonly service: ServiceSlice;
}
/** The guest the Objective-C runtime models: its CPU, heap and nested guest calls. */
export interface ObjcGuest {
  readonly cpu: GuestCPU;
  readonly heap: ObjcHeap;
  readonly callGuest: GuestCall;
  readonly threads: GuestThreads | undefined;
}
/** Messaging and ownership that every Objective-C bridge relies on. */
export interface MessageHost {
  readonly send: (
    self: number,
    name: string,
    args?: number[],
    optional?: boolean,
  ) => Promise<HostResult>;
  readonly lookup: (start: number, name: string) => MethodValue | null;
}
export function returnsStructure(method: ObjcMethod): method is StructureMethod {
  return "stret" in method && Boolean(method.stret);
}
/** The object pointer a message returned; void and other non-word results are nil. */
export function pointerResult(value: HostResult): number {
  return typeof value === "number" ? value : 0;
}
/** A service the runtime wires after the code that refers to it, as the original closures did. */
export function initialized<T>(value: T | undefined, name: string): T {
  if (value === undefined)
    throw new ReferenceError(`Cannot access '${name}' before initialization`);
  return value;
}
/** The gate a caller configured; calling a missing gate fails as the untyped runtime did. */
export function requiredGate(gate: HostGate | undefined): HostGate {
  if (!gate) throw new TypeError("hostGate is not a function");
  return gate;
}
