import type { GuestMemory } from "../memory/guest-memory";
import { write32 } from "../memory/guest-memory";
import type { LoopSource } from "../ios/foundation/loop-sources";
import { RunLoopMode } from "../ios/foundation/ports";
import type { GuestArguments } from "../ios/objc/host";
import type { LoopPlace } from "../ios/objc/main-loop-source";
import type { AudioContextSource, GuestCall } from "./guest-host";
import { soundPropertyImports } from "./system-sound-properties";

const FIRST_SOUND_ID = 0;
const MAX_SECONDS = 30;
const Status = { Parameter: -50, BadSound: -1500 } as const;
const CompletionArgument = { Sound: 0, RunLoop: 1, Mode: 2, Callback: 3, Reference: 4 } as const;
const PathArgument = { URL: 0, Output: 1 } as const;

export interface SystemSoundArchive {
  has(path: string): boolean;
  read(path: string): Promise<Uint8Array<ArrayBuffer>>;
}
/** The run loops the completions are called on. */
export interface SoundLoops {
  readonly belongs: LoopPlace;
  text(pointer: number): string;
}
type SoundImport = (args: GuestArguments) => number | void | Promise<number>;
interface Completion {
  readonly callback: number;
  readonly reference: number;
  readonly loop: number;
  readonly modes: ReadonlySet<string>;
}
interface SystemSound {
  buffer: AudioBuffer;
  ctx: AudioContext;
  source: AudioBufferSourceNode | null;
  completion: Completion | undefined;
  /** Whether it played to its end, which nobody was told yet. */
  completed: boolean;
}

function stop(sound: SystemSound): void {
  if (!sound.source) return;
  sound.source.onended = null;
  sound.source.stop();
  sound.source.disconnect();
  sound.source = null;
}

async function decodeSound(
  archive: SystemSoundArchive,
  ctx: AudioContext,
  path: string,
): Promise<AudioBuffer | null> {
  try {
    const bytes = await archive.read(path);
    const buffer = await ctx.decodeAudioData(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    return buffer.duration > MAX_SECONDS ? null : buffer;
  } catch {
    return null;
  }
}

function play(sound: SystemSound): void {
  stop(sound);
  sound.completed = false;
  const source = sound.ctx.createBufferSource();
  source.buffer = sound.buffer;
  source.connect(sound.ctx.destination);
  source.onended = () => {
    source.disconnect();
    sound.source = null;
    sound.completed = true;
  };
  sound.source = source;
  source.start();
}

/** The completions as a source of the run loops they were registered on. */
function completionSource(
  sounds: ReadonlyMap<number, SystemSound>,
  belongs: LoopPlace,
  callGuest: GuestCall,
): LoopSource {
  const due = ({ completed, completion }: SystemSound, loop: number, mode: string) =>
    completed && completion && belongs(completion, loop, mode) ? completion : undefined;
  const ready = (loop: number, mode: string): boolean => {
    for (const sound of sounds.values()) if (due(sound, loop, mode)) return true;
    return false;
  };
  const report = async (loop: number, mode: string): Promise<boolean> => {
    for (const [id, sound] of sounds) {
      const completion = due(sound, loop, mode);
      if (!completion) continue;
      // Taken first, as the callback may run the loop again.
      sound.completed = false;
      await callGuest(completion.callback, [id, completion.reference]);
    }
    return true;
  };
  const awaited = ({ completed, source, completion }: SystemSound) =>
    completed || source ? completion : undefined;
  return {
    ready,
    pump: (loop, mode) => ready(loop, mode) && report(loop, mode),
    waiting(loop, mode) {
      for (const sound of sounds.values()) {
        const completion = awaited(sound);
        if (completion && belongs(completion, loop, mode)) return true;
      }
      return false;
    },
    pending() {
      let count = 0;
      for (const sound of sounds.values()) if (awaited(sound)) count++;
      return count;
    },
  };
}
/** Audio Services owns the decoded clip; its completions wait for a turn of their run loop. */
export function systemSounds(
  cpu: GuestMemory,
  ipa: SystemSoundArchive,
  audioContext: AudioContextSource,
  fileURLPath: (url: number) => Promise<string | null>,
  callGuest: GuestCall,
  loops: SoundLoops,
) {
  const sounds = new Map<number, SystemSound>();
  let next = FIRST_SOUND_ID;
  const properties = soundPropertyImports(cpu, (id) => sounds.has(id));
  const playSound: SoundImport = (args) => {
    const sound = sounds.get(args(0));
    if (sound) play(sound);
  };
  const funcs: Record<string, SoundImport> = {
    ...properties.funcs,
    _AudioServicesCreateSystemSoundID: async (args) => {
      const url = args(PathArgument.URL),
        output = args(PathArgument.Output);
      if (!output) return Status.Parameter;
      write32(cpu, output, 0);
      if (!url) return Status.Parameter;
      const path = (await fileURLPath(url))?.replace(/^\/+/, ""),
        ctx = audioContext();
      if (!path || !ctx || !ipa.has(path)) return Status.BadSound;
      const buffer = await decodeSound(ipa, ctx, path);
      if (!buffer) return Status.BadSound;
      const id = ++next;
      sounds.set(id, { buffer, ctx, source: null, completion: undefined, completed: false });
      write32(cpu, output, id);
      return 0;
    },
    _AudioServicesDisposeSystemSoundID: (args) => {
      const sound = sounds.get(args(0));
      if (!sound) return Status.BadSound;
      stop(sound);
      sounds.delete(args(0));
      properties.forget(args(0));
      return 0;
    },
    _AudioServicesPlaySystemSound: playSound,
    _AudioServicesPlayAlertSound: playSound,
    _AudioServicesAddSystemSoundCompletion: (args) => {
      const sound = sounds.get(args(CompletionArgument.Sound));
      if (!args(CompletionArgument.Callback)) return Status.Parameter;
      if (!sound) return Status.BadSound;
      const mode = args(CompletionArgument.Mode);
      sound.completion = {
        callback: args(CompletionArgument.Callback),
        reference: args(CompletionArgument.Reference),
        loop: args(CompletionArgument.RunLoop),
        modes: new Set([mode ? loops.text(mode) : RunLoopMode.Default]),
      };
      return 0;
    },
    _AudioServicesRemoveSystemSoundCompletion: (args) => {
      const sound = sounds.get(args(0));
      if (sound) sound.completion = undefined;
    },
  };
  return {
    funcs,
    source: completionSource(sounds, loops.belongs, callGuest),
    close(): void {
      for (const sound of sounds.values()) stop(sound);
      sounds.clear();
    },
  };
}
