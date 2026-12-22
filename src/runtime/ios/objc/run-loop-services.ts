import { decodePlayerAudio } from "../../audio/player/decoder";
import { WebPlayerOutput } from "../../audio/player/output";
import { inspectAudioFile } from "../../audio/files/audio-file";
import { installCFNetwork } from "../cfnetwork/bindings";
import { bundleFunctions } from "../foundation/cf-bundle";
import { DataField } from "../foundation/data";
import { runDeadline } from "../foundation/ports";
import {
  runLoopSourceFunctions,
  type RunLoopQueries,
} from "../foundation/run-loop-source-functions";
import { allocatorDenied } from "../foundation/core-foundation/allocator";
import { RunLoopModes } from "../foundation/run-loop-modes";
import { runLoopObserverFunctions } from "../foundation/run-loop-observer-functions";
import { RunLoopObservers } from "../foundation/run-loop-observers";
import { RunLoopSources } from "../foundation/run-loop-sources";
import { runLoopUntil } from "../foundation/run-loop-until";
import { RunLoopTimerModes } from "../foundation/run-loop-timer-modes";
import { foundationRunLoop, type RunLoop } from "../foundation/runloop";
import { installAudioPlayers } from "../media/audio-player";
import { installMusicPlayer } from "../media/music-player";
import { installAccelerometer } from "../uikit/motion/accelerometer";
import { installDeviceOrientation } from "../uikit/motion/device-orientation";
import type { ObjcCore } from "./core";
import { isKind, standardHost } from "./core";
import type { DisplayLinks } from "./display-links";
import type { FoundationFrameworks } from "./foundation-frameworks";
import { installFileDescriptors } from "./file-descriptors";
import { MAIN_THREAD } from "./object-ownership";
import { runLoopTurns } from "./run-loop-turns";
import type { NestedUI } from "./application-main";
import { pointerResult } from "./runtime-types";

export type AudioPlayers = ReturnType<typeof installAudioPlayers>;
export type Accelerometer = ReturnType<typeof installAccelerometer>;
export type DeviceOrientations = ReturnType<typeof installDeviceOrientation>;
export interface RunLoopServices {
  readonly audioPlayers: AudioPlayers;
  readonly accelerometer: Accelerometer;
  readonly deviceOrientation: DeviceOrientations;
  readonly scheduler: RunLoop;
  readonly runLoopSources: RunLoopSources;
  readonly runLoopObservers: RunLoopObservers;
  /** CFNetwork's exported integer constants. */
  readonly networkData: (name: string) => number | undefined;
}
function dataBytes({ memory }: ObjcCore, pointer: number): Uint8Array {
  return memory.bytes(
    memory.read(pointer + DataField.Bytes),
    memory.read(pointer + DataField.Length),
  );
}
/** MPMusicPlayerController, AVAudioPlayer, UIAccelerometer and UIDevice orientation. */
function installMedia(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
): Pick<RunLoopServices, "audioPlayers" | "accelerometer" | "deviceOrientation"> {
  const { messenger, options } = core;
  const host = standardHost(core);
  const send = async (receiver: number, selector: string, args?: number[]) =>
    pointerResult(await messenger.send(receiver, selector, args));
  installMusicPlayer(host);
  const audioPlayers = installAudioPlayers({
    ...host,
    error: (code, domain) => frameworks.files.error(code, domain),
    loadURL: async (url) =>
      url && (await messenger.send(url, "isFileURL"))
        ? frameworks.files.contents(await send(url, "path"))
        : undefined,
    readData: (pointer) => dataBytes(core, pointer),
    decode: async (bytes) => {
      const context = options.audioOutput();
      if (!context || context.state === "closed") throw new Error("Audio output is unavailable");
      return {
        buffer: await decodePlayerAudio(bytes, context, (source) =>
          inspectAudioFile((offset, length) => source.read(offset, length), source.size),
        ),
        output: new WebPlayerOutput(context),
      };
    },
  });
  const accelerometer = installAccelerometer({ ...host, send });
  const deviceOrientation = installDeviceOrientation({
    ...host,
    send,
    classPointer: (name) => core.registry.names.get(name) ?? 0,
  });
  return { audioPlayers, accelerometer, deviceOrientation };
}
/** -[NSRunLoop run] and runUntilDate:. */
function installRuns({ registry, messenger, ownership }: ObjcCore, sources: RunLoopSources): void {
  const runUntil = (loop: number, deadline: number) =>
    runLoopUntil(sources, ownership.threadId(), loop, deadline);
  registry.method("NSRunLoop", false, "run", (self) => runUntil(self, Infinity));
  registry.method("NSRunLoop", false, "runUntilDate:", async (self, args) =>
    runUntil(self, await runDeadline(messenger.send, args(0))),
  );
}
/** CFRunLoopSource and the run loop functions CoreFoundation exports. */
function installSources(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
  displays: DisplayLinks,
  scheduler: RunLoop,
  nestedUI: NestedUI,
): { sources: RunLoopSources; observers: RunLoopObservers } {
  const { memory, ownership, messenger, guest, late, strings, registry } = core;
  const commonModes = new RunLoopModes();
  const observers = new RunLoopObservers(
    {
      ...standardHost(core),
      read: memory.read,
      callGuest: guest.callGuest,
      blocks: () => late.dispatch(),
      modeNames: (modes) =>
        isKind(core, modes, "NSArray")
          ? frameworks.input.items(modes).map(strings.text)
          : [strings.text(modes)],
    },
    commonModes,
  );
  const turns = (late.bindings.runLoopTurns = runLoopTurns(
    { scheduler, sources: frameworks.foundation.loopSources, threadId: ownership.threadId },
    nestedUI,
  ));
  const sources = (late.bindings.runLoopSources = new RunLoopSources({
    ...standardHost(core),
    observers,
    commonModes,
    read: memory.read,
    callGuest: guest.callGuest,
    currentLoop: () => displays.getRunLoop(),
    poll: async (loop, mode) => (await turns.poll(loop, mode)).delivered,
    pending: (loop, mode) => turns.pending(loop, mode),
    hasPort: (loop, mode) => frameworks.ports.hasPort(loop, mode) || turns.alive(loop, mode),
  }));
  const timers = new RunLoopTimerModes({
    commonModes,
    timerDue: (timer) => scheduler.timerDue(timer),
    scheduledTimers: (loop) => scheduler.scheduledTimers(loop),
    addTimer: async (loop, timer, mode) => {
      await messenger.send(loop, "addTimer:forMode:", [timer, mode]);
    },
    removeTimer: (timer) => scheduler.unscheduleTimer(timer),
    text: strings.text,
  });
  const queries: RunLoopQueries = {
    copyModes: async (names) => {
      const list = await messenger.send(registry.names.get("NSMutableArray") ?? 0, "array");
      if (typeof list !== "number") return 0;
      for (const name of names) await messenger.send(list, "addObject:", [strings.string(name)]);
      return ownership.retain(list);
    },
    copyCurrentMode: async (loop) => {
      const mode = await messenger.send(loop, "currentMode");
      return typeof mode === "number" && mode ? ownership.retain(mode) : 0;
    },
  };
  installRuns(core, sources);
  Object.assign(
    frameworks.cf.funcs,
    runLoopSourceFunctions(sources, observers, ownership.threadId, queries, memory.write),
    runLoopObserverFunctions({
      sources,
      observers,
      timers,
      commonModes,
      write: memory.write,
      denied: (allocator) =>
        allocatorDenied({ isKind: (pointer, name) => isKind(core, pointer, name) }, allocator),
    }),
    { _CFRunLoopGetMain: () => displays.getRunLoop(MAIN_THREAD) },
  );
  return { sources, observers };
}
/** CFNetwork's HTTP messages and streams, then CFBundle, on top of CoreFoundation. */
function installNetwork(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
  sources: RunLoopSources,
): (name: string) => number | undefined {
  const { memory, ownership, strings, messenger, data, guest, ipa, registry } = core;
  const { foundation: objects, input, files, cf } = frameworks;
  const network = installCFNetwork(
    {
      ...standardHost(core),
      read: memory.read,
      zero: memory.zero,
      readBytes: memory.bytes,
      callGuest: guest.callGuest,
      dataBytes: (pointer) => dataBytes(core, pointer),
      ownedData: (bytes) => data.archivedData(bytes),
      ownedDictionary: (entries) => ownership.retain(objects.property(entries)),
      ownedArray: (values) => input.array([...values]),
      ownedObjectDictionary: async (entries) => {
        const dictionary = pointerResult(
          await messenger.send(registry.names.get("NSMutableDictionary") ?? 0, "dictionary"),
        );
        for (const [key, value] of entries)
          await messenger.send(dictionary, "setObject:forKey:", [value, strings.string(key)]);
        return ownership.retain(dictionary);
      },
      dictionaryEntries: async (dictionary) => {
        const keys = pointerResult(await messenger.send(dictionary, "allKeys")),
          count = pointerResult(await messenger.send(keys, "count")),
          entries: (readonly [number, number])[] = [];
        for (let index = 0; index < count; index++) {
          const key = pointerResult(await messenger.send(keys, "objectAtIndex:", [index]));
          entries.push([
            key,
            pointerResult(await messenger.send(dictionary, "objectForKey:", [key])),
          ]);
        }
        return entries;
      },
      isKind: (object, name) => isKind(core, object, name),
      ownedURL: async (address) =>
        ownership.retain(
          pointerResult(
            await messenger.send(registry.names.get("NSURL") ?? 0, "URLWithString:", [
              strings.string(address),
            ]),
          ),
        ),
      urlString: async (url) =>
        strings.text(pointerResult(await messenger.send(url, "absoluteString"))),
      error: (domain, code) => ownership.retain(files.error(code, domain)),
    },
    sources,
  );
  Object.assign(cf.funcs, network.functions);
  const version = ipa.info["CFBundleVersion"];
  Object.assign(
    cf.funcs,
    bundleFunctions({
      version: typeof version === "string" ? version : undefined,
      mainBundle: async () =>
        pointerResult(await messenger.send(registry.names.get("NSBundle") ?? 0, "mainBundle")),
      readBytes: memory.bytes,
      text: strings.text,
      fileURL: async (path, directory) =>
        ownership.retain(
          pointerResult(
            await messenger.send(registry.names.get("NSURL") ?? 0, "fileURLWithPath:isDirectory:", [
              strings.string(path),
              Number(directory),
            ]),
          ),
        ),
    }),
  );
  return (name) => network.data(name);
}
/** Media players, the Foundation run loop, CFRunLoopSource and CFNetwork, in registration order. */
export function installRunLoopServices(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
  displays: DisplayLinks,
  nestedUI: NestedUI,
): RunLoopServices {
  const { registry, messenger, memory, guest, late } = core;
  const { audioPlayers, accelerometer, deviceOrientation } = installMedia(core, frameworks);
  const scheduler = (late.bindings.scheduler = foundationRunLoop({
    ...standardHost(core),
    cpu: guest.cpu,
    names: registry.names,
    send: messenger.send,
    threads: guest.threads,
    read: memory.read,
    callGuest: guest.callGuest,
    withAnimation: frameworks.input.withAnimation,
    threadIdentity: frameworks.foundation.threadIdentity,
    getDispatch: late.dispatch,
    runLoop: displays.getRunLoop,
  }));
  const { sources: runLoopSources, observers: runLoopObservers } = installSources(
    core,
    frameworks,
    displays,
    scheduler,
    nestedUI,
  );
  installFileDescriptors(core, frameworks, runLoopSources);
  const networkData = installNetwork(core, frameworks, runLoopSources);
  return {
    audioPlayers,
    accelerometer,
    deviceOrientation,
    scheduler,
    runLoopSources,
    runLoopObservers,
    networkData,
  };
}
