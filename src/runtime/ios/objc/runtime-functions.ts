import { gameControllerFunctions } from "../gamecontroller/install";
import { glkitMathFunctions } from "../glkit/math/functions";
import type { geometry } from "../../graphics/core-graphics/geometry";
import { geometryStringFunctions } from "../foundation/archives/geometry-coding";
import { imageDrawingFunctions } from "../uikit/image/drawing-functions";
import { rectDrawingFunctions } from "../uikit/image/rect-functions";
import { textAlignmentFunctions } from "../uikit/text-alignment-functions";
import { avGeometryFunctions } from "../media/av-geometry";
import { cfNetwork } from "../cfnetwork/cfnetwork";
import { addressBookFunctions } from "../services/address-book";
import { coreMediaTimeFunctions } from "../media/core-media-time";
import { photoAlbumFunctions } from "../services/photo-album";
import type { ServiceHost } from "../services/host";
import { replyLater } from "../services/host";
import { accessibilityConversions } from "../uikit/view/accessibility-geometry";
import { accessibilityFunctions } from "../uikit/accessibility-functions";
import type { Exceptions } from "./app-services";
import { arcFunctions } from "./arc-functions";
import { blockImplementationFunctions } from "./block-implementations";
import { blockServices } from "./block-services";
import { introspectionFunctions } from "./introspection-functions";
import { runtimeHandlerFunctions } from "./runtime-handlers";
import { objectRuntimeFunctions } from "./object-runtime";
import { ClassField } from "./class-registry";
import type { ObjcCore } from "./core";
import { isKind, standardHost } from "./core";
import { DispatchMode } from "./messaging";
import type { FoundationFrameworks } from "./foundation-frameworks";
import { coreFoundationFunctions } from "./core-foundation-functions";
import { foundationFunctions } from "./foundation-functions";
import { locationFunctions } from "../services/location-functions";
import { uniformTypeFunctions } from "./uniform-type-functions";
import { Argument, type GuestArguments, type HostResult } from "./host";
import type { InvocationRuntime } from "./invocation-calls";
import { propertyAccessors, structCopyImports } from "./properties";
import { pointerResult } from "./runtime-types";
import type { Association } from "./root-object";

const HEX = 16;
const POLICY_MASK = 0xff;
/** objc_AssociationPolicy values that take a reference; the others are assign. */
const AssociationPolicy = { Retain: 1, Copy: 3 } as const;
const SYNC_NOT_OWNING_THREAD = -1;
export type GuestFunctions = Record<string, (args: GuestArguments) => unknown>;
export type Geometry = ReturnType<typeof geometry>;
export interface ExceptionThrowing {
  readonly throwException: (exception: number) => Promise<HostResult>;
  readonly functions: GuestFunctions;
}
/** objc_exception_throw and the uncaught exception handler it calls before failing. */
export function exceptionThrowing(core: ObjcCore, exceptions: () => Exceptions): ExceptionThrowing {
  const { guest, options } = core;
  let uncaughtHandler = 0;
  const uncaught = async (exception: number) => {
    if (uncaughtHandler) await guest.callGuest(uncaughtHandler, [exception]);
  };
  const plain = (exception: number) =>
    `Uncaught guest Objective-C exception at 0x${exception.toString(HEX)}`;
  const failure = (exception: number): Error => {
    const description = exceptions().describe(exception);
    return new Error(`${plain(exception)}${description ? ` (${description})` : ""}`);
  };
  const throwException = async (exception: number): Promise<HostResult> => {
    if (options.cxx) {
      try {
        return await options.cxx.throwObjC(exception, () => uncaught(exception));
      } catch (error) {
        throw error instanceof Error && error.message === plain(exception)
          ? failure(exception)
          : error;
      }
    }
    await uncaught(exception);
    throw failure(exception);
  };
  return {
    throwException,
    functions: {
      _NSSetUncaughtExceptionHandler: (a: GuestArguments) => {
        uncaughtHandler = a(Argument.First);
      },
      _NSGetUncaughtExceptionHandler: () => uncaughtHandler,
      _objc_setUncaughtExceptionHandler: (a: GuestArguments) => {
        const previous = uncaughtHandler;
        uncaughtHandler = a(Argument.First);
        return previous;
      },
      _objc_exception_throw: (a: GuestArguments) => throwException(a(Argument.First)),
    },
  };
}
/** Associated objects, fast enumeration mutation and @synchronized monitors. */
function objectFunctions({ root, ownership, messenger }: ObjcCore): GuestFunctions {
  const monitors = new Map<number, { readonly owner: number; depth: number }>();
  return {
    _objc_setAssociatedObject: async (a: GuestArguments) => {
      const owner = a(Argument.First),
        key = a(Argument.Second),
        object = a(Argument.Third),
        policy = a(Argument.Fourth) & POLICY_MASK;
      if (!owner) return;
      let map = root.associations.get(owner);
      if (!map) root.associations.set(owner, (map = new Map<number, Association>()));
      const value = object
        ? policy === AssociationPolicy.Copy
          ? pointerResult(await messenger.send(object, "copy"))
          : policy === AssociationPolicy.Retain
            ? ownership.retain(object)
            : object
        : 0;
      const old = map.get(key);
      if (value) map.set(key, { value, policy });
      else map.delete(key);
      if (old?.policy) await ownership.releaseFromHost(old.value);
    },
    _objc_getAssociatedObject: (a: GuestArguments) =>
      root.associations.get(a(0))?.get(a(1))?.value ?? 0,
    _objc_sync_enter: (a: GuestArguments) => {
      const object = a(0),
        owner = ownership.threadId();
      if (!object) return 0;
      const take = () => {
        const monitor = monitors.get(object);
        if (monitor && monitor.owner !== owner) return undefined;
        if (monitor) monitor.depth++;
        else monitors.set(object, { owner, depth: 1 });
        return 0;
      };
      return take() ?? { wait: take };
    },
    _objc_sync_exit: (a: GuestArguments) => {
      const object = a(0),
        monitor = monitors.get(object);
      if (!object) return 0;
      if (!monitor || monitor.owner !== ownership.threadId()) return SYNC_NOT_OWNING_THREAD;
      if (!--monitor.depth) monitors.delete(object);
      return 0;
    },
  };
}
/** UIApplicationMain, objc_msgSend and its variants, and selector and class lookup. */
function messagingFunctions(
  core: ObjcCore,
  applicationMain: (args: GuestArguments) => Promise<never>,
): GuestFunctions {
  const { memory, registry, messenger, root, late } = core;
  const { dispatch } = messenger;
  const classNamed = (name: string) =>
    registry.names.get(name) ?? late.bindings.classNamed?.(name) ?? 0;
  return {
    _UIApplicationMain: applicationMain,
    _objc_msgSend: (a: GuestArguments) => dispatch(a),
    _objc_msgSendSuper2: (a: GuestArguments) => dispatch(a, DispatchMode.Super2),
    _objc_msgSendSuper: (a: GuestArguments) => dispatch(a, DispatchMode.Super),
    _objc_msgSend_stret: (a: GuestArguments) => dispatch(a, DispatchMode.Normal, true),
    _objc_msgSendSuper_stret: (a: GuestArguments) => dispatch(a, DispatchMode.Super, true),
    _objc_msgSendSuper2_stret: (a: GuestArguments) => dispatch(a, DispatchMode.Super2, true),
    _sel_registerName: (a: GuestArguments) => registry.selector(memory.cString(a(0))),
    _sel_getUid: (a: GuestArguments) => registry.selector(memory.cString(a(0))),
    _sel_getName: (a: GuestArguments) => a(0),
    _sel_isEqual: (a: GuestArguments) => Number(a(0) === a(1)),
    _objc_getClass: (a: GuestArguments) => classNamed(memory.cString(a(0))),
    _objc_lookUpClass: (a: GuestArguments) => classNamed(memory.cString(a(0))),
    _objc_getMetaClass: (a: GuestArguments) => {
      const cls = registry.names.get(memory.cString(a(0)));
      return cls ? memory.read(cls) : 0;
    },
    _objc_getRequiredClass: (a: GuestArguments) => {
      const name = memory.cString(a(0)),
        cls = registry.names.get(name);
      if (!cls) throw new Error(`Required Objective-C class ${name} does not exist`);
      return cls;
    },
    _object_getClass: (a: GuestArguments) => (a(0) ? memory.read(a(0)) : 0),
    _class_createInstance: (a: GuestArguments) => (a(0) ? root.allocateObject(a(0), a(1)) : 0),
    _NSAllocateObject: (a: GuestArguments) => (a(0) ? root.allocateObject(a(0), a(1)) : 0),
    _object_dispose: (a: GuestArguments) => {
      if (a(0)) return root.dispose(a(0));
    },
  };
}
/** Reference counting, autorelease pools and the NSString class and selector bridges. */
function ownershipFunctions(core: ObjcCore): GuestFunctions {
  const { memory, registry, ownership, strings, late } = core;
  const { text, string } = strings;
  const classNamed = (name: string) => late.bindings.classNamed?.(name) ?? 0;
  return {
    _class_getSuperclass: (a: GuestArguments) =>
      a(0) ? memory.read(a(0) + ClassField.Superclass) : 0,
    _objc_retain: (a: GuestArguments) => ownership.retain(a(0)),
    _objc_release: (a: GuestArguments) => ownership.release(a(0)),
    _objc_autorelease: (a: GuestArguments) => ownership.autorelease(a(0)),
    _objc_retainAutoreleasedReturnValue: (a: GuestArguments) => ownership.retain(a(0)),
    _objc_autoreleaseReturnValue: (a: GuestArguments) => ownership.autorelease(a(0)),
    _objc_autoreleasePoolPush: () => ownership.poolPush(),
    _objc_autoreleasePoolPop: (a: GuestArguments) => ownership.poolDrain(a(0)),
    _NSClassFromString: (a: GuestArguments) => (a(0) ? classNamed(text(a(0))) : 0),
    _NSStringFromClass: (a: GuestArguments) => (a(0) ? string(registry.record(a(0)).name) : 0),
    _NSSelectorFromString: (a: GuestArguments) => (a(0) ? registry.selector(text(a(0))) : 0),
    _NSStringFromSelector: (a: GuestArguments) => (a(0) ? string(memory.cString(a(0))) : 0),
  };
}
export interface FunctionParts {
  readonly core: ObjcCore;
  readonly frameworks: FoundationFrameworks;
  readonly invocation: InvocationRuntime;
  readonly cg: Geometry;
  readonly exceptions: ExceptionThrowing;
  readonly services: ServiceHost;
  readonly applicationMain: (args: GuestArguments) => Promise<never>;
}
function assistiveFunctions({ core, services }: FunctionParts): GuestFunctions {
  return {
    ...accessibilityFunctions(),
    ...accessibilityConversions({
      ...standardHost(core),
      toWindow: (point, view) => core.late.input().toWindow(point, view),
      refuse: (block) => replyLater(services, block, () => [0]),
    }),
  };
}
/** Every C function the runtime exports to the guest, later entries overriding earlier ones. */
export function runtimeFunctions(parts: FunctionParts): GuestFunctions {
  const { core, frameworks, cg } = parts;
  const { memory, registry, ownership, messenger, data, guest } = core;
  return {
    ...cg.funcs,
    ...frameworks.cf.funcs,
    ...cfNetwork({
      cpu: guest.cpu,
      heap: guest.heap,
      read: memory.read,
      write: memory.write,
      hostClass: registry.hostClass,
      method: registry.method,
      names: registry.names,
      alloc: ownership.alloc,
      destroy: ownership.destroy,
      text: core.strings.text,
      callGuest: guest.callGuest,
      array: frameworks.input.array,
      dataFrom: data.createData,
      release: ownership.releaseFromHost,
      dispatch: core.late.dispatch,
      error: (code, domain) => ownership.retain(frameworks.files.error(code, domain)),
    }),
    ...structCopyImports({ readBytes: memory.bytes, writeBytes: memory.writeBytes }),
    ...propertyAccessors({
      read: memory.read,
      write: memory.write,
      retain: ownership.retain,
      release: ownership.releaseFromHost,
      autorelease: ownership.autorelease,
      send: async (pointer, selector, args) =>
        pointerResult(await messenger.send(pointer, selector, args)),
    }),
    ...objectFunctions(core),
    ...parts.exceptions.functions,
    ...foundationFunctions(core, frameworks),
    ...uniformTypeFunctions(core, frameworks),
    ...coreFoundationFunctions(core, frameworks),
    ...geometryStringFunctions({ ...core.strings, write: memory.write }),
    ...glkitMathFunctions({ ...standardHost(core), memory }),
    ...gameControllerFunctions(core),
    ...imageDrawingFunctions({
      coreGraphics: () => ownership.coreGraphics,
      images: () => core.late.input().images,
      screenScale: () => core.late.input().screenScale,
      data: (bytes) => ownership.autorelease(data.archivedData(bytes)),
    }),
    ...rectDrawingFunctions({ coreGraphics: () => ownership.coreGraphics }),
    ...textAlignmentFunctions,
    ...avGeometryFunctions(memory.write),
    ...locationFunctions(memory.write),
    ...addressBookFunctions({
      ...standardHost(core),
      ...blockServices(core),
      later: (task) => core.late.scheduler().later(task),
      send: async (pointer, selector, args) =>
        pointerResult(await messenger.send(pointer, selector, args)),
      array: (values) => ownership.retain(frameworks.input.array([...values])),
      error: (code, domain) => frameworks.files.error(code, domain),
      isKind: (pointer, name) => isKind(core, pointer, name),
    }),
    ...coreMediaTimeFunctions(memory.writeBytes),
    ...assistiveFunctions(parts),
    ...photoAlbumFunctions({
      later: (task) => core.late.scheduler().later(task),
      send: messenger.send,
      error: (code, domain) => frameworks.files.error(code, domain),
      selectorName: memory.cString,
    }),
    ...messagingFunctions(core, parts.applicationMain),
    ...introspectionFunctions(core, frameworks, parts.invocation),
    ...ownershipFunctions(core),
    ...arcFunctions(core),
    ...objectRuntimeFunctions(core),
    ...blockImplementationFunctions(core),
    ...runtimeHandlerFunctions(core),
  };
}
