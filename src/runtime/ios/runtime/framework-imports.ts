import { prepareDecoder } from "../../audio/codecs/decoder-modules";
import { audioConverters } from "../../audio/converter/imports";
import { audioFormatImports } from "../../audio/format/imports";
import { audioFileStreams } from "../../audio/files/stream/imports";
import { audioFiles } from "../../audio/files/audio-file";
import { extendedAudioFiles } from "../../audio/files/extended-file";
import type { AudioFileIO } from "../../audio/files/source";
import type { AudioFileRecord } from "../../audio/files/types";
import { systemSounds } from "../../audio/system-sound";
import { mainLoopSource } from "../objc/main-loop-source";
import { audioToolbox } from "../../audio/toolbox/imports";
import { coreGraphics } from "../../graphics/core-graphics/coregraphics";
import { remoteDrawable } from "../../graphics/drawable";
import { glesImports } from "../../graphics/gles";
import { localGlInvoke, remoteGlInvoke } from "../../graphics/host-calls";
import type { RemoteGraphics } from "../../graphics/remote/remote-graphics";
import { read32 } from "../../memory/guest-memory";
import { guestSqlite } from "../../sqlite/sqlite";
import { vdspFunctions } from "../accelerate/vdsp";
import { vImageFunctions } from "../accelerate/vimage";
import { commonCrypto } from "../crypto/commoncrypto";
import { compressionImports } from "../libc/compression";
import { objcImports } from "../objc/objc";
import type { GuestArguments } from "../objc/host";
import type { ObjcRuntime } from "../objc/runtime-api";
import type { ObjcExceptionRuntime, PageGraphics } from "../objc/runtime-types";
import type { CoreGraphicsObjc } from "../../graphics/core-graphics/quartz-objects";
import type { CxxImports } from "../../cxx/cxx";
import { dispatchImports } from "../threads/dispatch";
import { registerValue } from "../threads/thread-types";
import { appDatabases } from "./app-databases";
import type { ImportContext, SystemLayer } from "./guest-imports";
import type { HostFunction } from "./host-gates";
import { renderCounts } from "./snapshot";

function isHostFunction(value: unknown): value is HostFunction {
  return typeof value === "function";
}
function isCloser(value: unknown): value is () => unknown {
  return typeof value === "function";
}

/** C++ unwinding for Objective-C throws; present whenever the C++ imports have an unwinder. */
function exceptionRuntime(cxx: CxxImports): { cxx?: ObjcExceptionRuntime } {
  const { objcType, throwObjC } = cxx;
  return objcType && throwObjC ? { cxx: { objcType, throwObjC } } : {};
}
/** The Objective-C services Core Graphics reads CFData and strings through. */
function quartzHost(objc: ObjcRuntime): CoreGraphicsObjc {
  const word =
    (name: string) =>
    (args: GuestArguments): number => {
      const fn = objc.funcs[name];
      if (!fn) throw new TypeError(`objc.funcs.${name} is not a function`);
      return registerValue(fn(args));
    };
  return {
    currentThreadId: objc.currentThreadId,
    funcs: {
      _CFDataGetBytePtr: word("_CFDataGetBytePtr"),
      _CFDataGetLength: word("_CFDataGetLength"),
      _CFDataCreate: word("_CFDataCreate"),
      _CFArrayGetCount: word("_CFArrayGetCount"),
      _CFArrayGetValueAtIndex: word("_CFArrayGetValueAtIndex"),
    },
    retainObject: objc.retainObject,
    releaseObject: objc.releaseObject,
    stringText: objc.stringText,
    imageIo: objc.imageIo,
    coreText: objc.coreText,
    fonts: objc.installedFonts,
  };
}

/** File access for audio files, through the guest's own libc. */
function audioFileIO(
  { cpu, heap }: ImportContext,
  funcs: SystemLayer["sys"]["funcs"],
  objc: ObjcRuntime,
): AudioFileIO {
  const imported = (name: string) => {
    const fn = funcs[name];
    if (!fn) throw new TypeError(`sys.funcs.${name} is not a function`);
    return fn;
  };
  return {
    path: (url) => objc.fileURLPath(url),
    errno: () => read32(cpu, registerValue(imported("___error")(() => 0))),
    allocate: (n) => heap.alloc(n),
    free: (p) => heap.free(p),
    string: (s) => heap.string(s),
    read: (p, n) => cpu.read(p, n),
    write: (p, bytes) => cpu.write(p, bytes),
    word: (p) => read32(cpu, p),
    invoke: async (name, args) => {
      const value = await imported(name)((i) => args[i] ?? 0);
      return typeof value === "bigint" ? value : registerValue(value);
    },
  };
}

/** Audio Services, audio queues and the audio session, which call the app on its run loops. */
function installSounds(
  { cpu, ipa, options, runner, resources }: ImportContext,
  { audio, queues }: SystemLayer,
  objc: ObjcRuntime,
) {
  const loops = { belongs: objc.loopPlace, text: objc.stringText };
  const sounds = systemSounds(
    cpu,
    ipa,
    options.audioContext,
    (url) => objc.fileURLPath(url),
    runner.nested,
    loops,
  );
  resources.sounds = sounds;
  const session = { ready: audio.sessionReady, pump: () => audio.pumpSession(objc) };
  objc.addLoopSource(sounds.source);
  objc.addLoopSource(queues.loopSource(loops));
  objc.addLoopSource(mainLoopSource(session, objc.loopPlace));
  return sounds;
}
/** The Objective-C runtime with the frameworks over it: Core Graphics, sounds, audio files and dispatch. */
export function frameworkLayer(
  context: ImportContext,
  system: SystemLayer,
  remoteGraphics: RemoteGraphics | undefined,
) {
  const { cpu, heap, ipa, options, report, gates, threads, runner, resources } = context,
    { parts } = report.state,
    { audioContext, diagnostic } = options,
    { nested } = runner,
    { sys, cxx, audio } = system;
  const graphics: () => PageGraphics = remoteGraphics
    ? () => ({ canvas: remoteGraphics.canvas, worker: true })
    : options.graphics;
  const databases = appDatabases(context, system);
  resources.closeDatabases = () => databases.saves.close();
  const objc = objcImports(cpu, heap, ipa, graphics, nested, options.signal, runner.service, {
    ...{ threads, sys, databases, audio },
    audioOutput: audioContext,
    ...(options.mediaHost ? { mediaHost: options.mediaHost } : {}),
    ...(options.closing ? { closing: options.closing } : {}),
    ...(options.needsMovieResume ? { needsMovieResume: options.needsMovieResume } : {}),
    diagnostic,
    hostGate: gates.hostGate,
    ...exceptionRuntime(cxx),
    ...(remoteGraphics
      ? { drawable: (geometry) => remoteDrawable(remoteGraphics.command, geometry, diagnostic) }
      : {}),
    onLifecycle: report.milestone,
    glPresented: () => renderCounts(report.state).presentedFrames > 0,
    onPresent: report.present,
    onUIKitFrame: report.uiKitFrame,
  });
  parts.objc = objc;
  const cg = coreGraphics(cpu, heap, quartzHost(objc), {
    readFile: async (path) => {
      const result = await sys.readFile(path);
      return typeof result === "number" ? undefined : result;
    },
    urlPath: (url) => objc.fileURLPath(url),
    callGuest: (target, args) => nested(target, args),
  });
  objc.attachCoreGraphics(cg);
  system.audio.bindSessionObjects(objc.audioSessionObjects);
  const sounds = installSounds(context, system, objc);
  const io = audioFileIO(context, sys.funcs, objc);
  const openFiles = new Map<number, AudioFileRecord>(),
    fileAudio = audioFiles(cpu, heap, nested, io, openFiles),
    extendedAudio = extendedAudioFiles(cpu, io);
  void prepareDecoder(context.image.imports, ipa.entries.keys());
  const converters = audioConverters(cpu, heap, nested),
    audioStreams = {
      ...audioFileStreams(cpu, heap, nested),
      ...audioFormatImports(cpu),
    };
  const close: unknown = Object.getOwnPropertyDescriptor(fileAudio, "close")?.value;
  resources.closeAudioFiles = async () => {
    await extendedAudio.close();
    if (isCloser(close)) await close();
  };
  const dispatch = dispatchImports(cpu, heap, threads, nested, objc, gates.hostGate);
  objc.setDispatch(dispatch);
  const toolbox = {
    runtime: audio.runtime,
    queues: system.queues.registry,
    files: openFiles,
    extended: extendedAudio.registry,
    io,
    data: (name: string) => objc.resolveData(name) ?? 0,
    gate: (name: string, run: HostFunction) =>
      gates.hostGate({ name, library: "AudioToolbox" }, run),
    text: objc.stringText,
    warn: (message: string) => diagnostic("warn", "audio", message),
  };
  return {
    ...{ objc, databases, cg, sounds, dispatch },
    ...{ fileAudio, extendedAudio, converters, audioStreams },
    toolbox,
  };
}
export type FrameworkLayer = ReturnType<typeof frameworkLayer>;

/** Every host import by name; a later table's entry replaces an earlier one's. */
function hostFunctions(tables: readonly object[]): Map<string, HostFunction | undefined> {
  const funcs = new Map<string, HostFunction | undefined>();
  for (const table of tables)
    for (const [name, value] of Object.entries(table))
      funcs.set(name, isHostFunction(value) ? value : undefined);
  return funcs;
}

export interface GraphicsWords {
  /** The guest word glGetError's fast path reads, or zero. */
  errorFlag: number;
  /** The guest words the bind fast paths read, or zero. */
  bindingShadow: number;
}

/** The import table the linker binds, with the GL fast paths' shared words. */
export function collectFunctions(
  context: ImportContext,
  system: SystemLayer,
  frameworks: FrameworkLayer,
  remoteGraphics: RemoteGraphics | undefined,
): { funcs: Map<string, HostFunction | undefined>; words: GraphicsWords } {
  const { cpu, heap, options, threads, runner, resources } = context,
    { sys, cxx, audio, al, queues, jumps } = system,
    { objc, databases, dispatch, cg, sounds, fileAudio, extendedAudio, converters, audioStreams } =
      frameworks;
  const words: GraphicsWords = { errorFlag: 0, bindingShadow: 0 };
  const state = (): readonly [number, number] => [objc.graphicsAPI(), objc.graphicsContext()];
  const call = async (name: string, ...args: number[]): Promise<number> => {
    const found = funcs.get(name);
    if (!found) throw new TypeError(`${name} is not a function`);
    return registerValue((await found((index) => args[index] ?? 0)) ?? 0);
  };
  const funcs = hostFunctions([
    sys.funcs,
    jumps,
    cxx.funcs,
    objc.funcs,
    threads.funcs,
    dispatch.funcs,
    cg.funcs,
    audio.funcs,
    al.funcs,
    queues.funcs,
    sounds.funcs,
    fileAudio,
    extendedAudio.funcs,
    converters,
    audioStreams,
    audioToolbox({ ...frameworks.toolbox, call }),
    commonCrypto(cpu, heap),
    compressionImports(cpu, heap, options.signal),
    vdspFunctions(cpu),
    vImageFunctions(cpu),
    guestSqlite(cpu, heap, databases, runner.nested, runner.nestedSync, options.diagnostic),
    remoteGraphics
      ? remoteGraphics.imports(cpu, state)
      : glesImports(cpu, heap, options.graphics, options.diagnostic, {
          currentAPI: objc.graphicsAPI,
          currentContext: objc.graphicsContext,
          onClose: (close) => {
            resources.closeGraphics = close;
          },
          onErrorFlag: (address) => {
            words.errorFlag = address;
          },
          onBindingShadow: (address) => {
            words.bindingShadow = address;
          },
        }),
  ]);
  if (remoteGraphics) {
    words.errorFlag = remoteGraphics.errorFlag;
    words.bindingShadow = remoteGraphics.bindingShadow;
  }
  objc.attachGraphicsCalls(
    remoteGraphics
      ? remoteGlInvoke({ link: remoteGraphics.link, heap, memory: cpu, state })
      : localGlInvoke(funcs),
  );
  return { funcs, words };
}
