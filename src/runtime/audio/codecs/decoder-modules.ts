import createMpegAudio, { type MpegAudio } from "../../../../web/vendor/mpeg-audio.mjs";

/** Decoders kept for the next stream, because browsers are slow to give up WebAssembly memory. */
const MAX_IDLE = 4;
/** After a failed download games get errors at once for this long, instead of waiting every time. */
const RETRY_MILLISECONDS = 30_000;
/** Functions that need a decoder for most of what games give them. */
const USERS: readonly string[] = [
  "_AudioQueueNewOutput",
  "_AudioConverterNew",
  "_ExtAudioFileOpenURL",
];
/** It leaves most formats to the browser, but no browser knows CAF files. */
const PLAYER = "_OBJC_CLASS_$_AVAudioPlayer";
const CAF_FILE = /\.caff?$/i;

const idle: MpegAudio[] = [];
let retryAt = 0;

/** A module no stream uses, or undefined when it cannot be loaded. */
export async function acquire(): Promise<MpegAudio | undefined> {
  const ready = idle.pop();
  if (ready || performance.now() < retryAt) return ready;
  try {
    return await createMpegAudio();
  } catch {
    retryAt = performance.now() + RETRY_MILLISECONDS;
    return undefined;
  }
}
export function release(module: MpegAudio): void {
  if (idle.length < MAX_IDLE) idle.push(module);
}
/** Starts the download for an app whose imports and files show that it needs a decoder. */
export async function prepareDecoder(
  imports: readonly { readonly name: string }[],
  files: Iterable<string>,
): Promise<void> {
  const needed =
    imports.some(({ name }) => USERS.includes(name)) ||
    (imports.some(({ name }) => name === PLAYER) && [...files].some((path) => CAF_FILE.test(path)));
  if (!needed) return;
  const module = await acquire();
  if (module) release(module);
}

/** Copies bytes to the module's input. */
export function put(module: MpegAudio, bytes: Uint8Array): boolean {
  const at = module.input(bytes.length);
  if (at) new Uint8Array(module.memory.buffer, at, bytes.length).set(bytes);
  return at !== 0;
}
