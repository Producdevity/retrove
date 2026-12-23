import { decodePlayerAudio } from "../../audio/player/decoder";
import { WebPlayerOutput } from "../../audio/player/output";
import { inspectAudioFile } from "../../audio/files/audio-file";
import { installCFNetwork } from "../cfnetwork/bindings";
import { bundleFunctions } from "../foundation/cf-bundle";
import { DataField } from "../foundation/data";
import type { RunLoopSources } from "../foundation/run-loop-sources";
import { foundationRunLoop, type RunLoop } from "../foundation/runloop";
import { installAudioPlayers } from "../media/audio-player";
import { inOrder, type Pump } from "../runtime/in-order";
import { installMusicPlayer } from "../media/music-player";
import { installAccelerometer } from "../uikit/motion/accelerometer";
import { installDeviceOrientation } from "../uikit/motion/device-orientation";
import type { ObjcCore } from "./core";
import { isKind, standardHost } from "./core";
import type { DisplayLinks } from "./display-links";
import type { FoundationFrameworks } from "./foundation-frameworks";
import { installFileDescriptors } from "./file-descriptors";
import type { NestedUI } from "./nested-ui";
import { installRunLoops, type RunLoops } from "./run-loops";
import { pointerResult } from "./runtime-types";

export type AudioPlayers = ReturnType<typeof installAudioPlayers>;
export type Accelerometer = ReturnType<typeof installAccelerometer>;
export interface RunLoopServices extends RunLoops {
  readonly audioPlayers: AudioPlayers;
  readonly accelerometer: Accelerometer;
  readonly scheduler: RunLoop;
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
): Pick<RunLoopServices, "audioPlayers" | "accelerometer"> {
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
    dictionary: (entries) => frameworks.foundation.property(entries),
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
  const motion: readonly Pump<boolean>[] = [
    (active) => accelerometer.pump(active),
    (active) => deviceOrientation.pump(active),
  ];
  core.late.bindings.motion = (active) => inOrder(motion, active);
  return { audioPlayers, accelerometer };
}
/** CFNetwork's HTTP messages and streams, then CFBundle, on top of CoreFoundation. */
function installNetwork(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
  sources: RunLoopSources,
): (name: string) => number | undefined {
  const { memory, ownership, strings, messenger, data, guest, registry } = core;
  const { foundation: objects, input, files, cf } = frameworks;
  const network = installCFNetwork(
    {
      ...standardHost(core),
      read: memory.read,
      zero: memory.zero,
      readBytes: memory.bytes,
      writeBytes: memory.writeBytes,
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
      networkStream: async (direction, kept = []) => {
        const name = direction === "read" ? "__CFNetworkInputStream" : "__CFNetworkOutputStream";
        const stream = pointerResult(await messenger.send(registry.names.get(name) ?? 0, "new"));
        for (const [index, object] of kept.entries())
          await messenger.send(stream, "setProperty:forKey:", [
            object,
            strings.string(`_kept${index}`),
          ]);
        return stream;
      },
      error: (domain, code) => ownership.retain(files.error(code, domain)),
    },
    sources,
  );
  Object.assign(cf.funcs, network.functions);
  installBundleFunctions(core, cf);
  return (name) => network.data(name);
}
function installBundleFunctions(
  { ipa, messenger, registry, memory, strings, ownership }: ObjcCore,
  cf: FoundationFrameworks["cf"],
): void {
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
}
/** Media players, the Foundation run loop, CFRunLoopSource and CFNetwork, in registration order. */
export function installRunLoopServices(
  core: ObjcCore,
  frameworks: FoundationFrameworks,
  displays: DisplayLinks,
  nestedUI: NestedUI,
): RunLoopServices {
  const { registry, messenger, memory, guest, late, strings } = core;
  const { audioPlayers, accelerometer } = installMedia(core, frameworks);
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
    commonModes: displays.commonModes,
    text: strings.text,
    modeNames: (array) => (array ? frameworks.input.items(array).map(strings.text) : []),
  }));
  guest.threads?.onExit?.(async (thread) => {
    const loop = displays.knownRunLoop(thread);
    await scheduler.forget(thread, loop);
    if (loop !== undefined) await forgetLoop(loop);
    messenger.forgetThread(thread);
  });
  const loops = installRunLoops(core, frameworks, displays, scheduler, nestedUI),
    { runLoopSources } = loops;
  late.bindings.runLoopSources = runLoopSources;
  /** Lets go of what is left on the run loop of a thread that has ended. */
  const forgetLoop = async (loop: number): Promise<void> => {
    loops.runs.forget(loop);
    await runLoopSources.forget(loop);
    await loops.runLoopObservers.forget(loop);
    await frameworks.ports.forget(loop);
    await frameworks.foundation.loopSources.forget(loop);
    displays.commonModes.forget(loop);
  };
  installFileDescriptors(core, frameworks, runLoopSources);
  const networkData = installNetwork(core, frameworks, runLoopSources);
  return {
    audioPlayers,
    accelerometer,
    scheduler,
    ...loops,
    networkData,
  };
}
