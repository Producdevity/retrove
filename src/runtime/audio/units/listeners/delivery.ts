import type { ToolboxHost } from "../../toolbox/host";
import { hostNow } from "../../toolbox/time-stamp";
import { BLOCK_INVOKE_OFFSET } from "../../../ios/foundation/host/constants";
import { read32 } from "../../../memory/guest-memory";
import { doubleWords, wideWords } from "../../toolbox/words";
import { withBytes } from "../../toolbox/values";

const DEFAULT_MODE = "_kCFRunLoopDefaultMode";
/** Seconds from 1970 to 2001, where CFAbsoluteTime starts. */
const REFERENCE_DATE = 978_307_200;
const MILLISECONDS = 1000;
const CONTEXT_WORDS = 5;
const CONTEXT_INFO = 1;

/** Where a listener wants its callbacks: a function on a run loop, or a block on a dispatch queue. */
export type Destination =
  | { readonly proc: number; readonly user: number; readonly loop: number; readonly mode: number }
  | { readonly block: number; readonly queue: number };

/** Has the guest call `gate` with `context` at the host time `when`, where the listener lives. */
export async function runAt(
  host: ToolboxHost,
  destination: Destination,
  gates: { timer: number; work: number },
  context: number,
  when: number,
): Promise<void> {
  if ("block" in destination) {
    const { queue } = destination;
    await host.call(
      "_dispatch_after_f",
      ...wideWords(BigInt(Math.ceil(when))),
      queue,
      context,
      gates.work,
    );
    return;
  }
  const delay = Math.max(0, (when - hostNow()) / (MILLISECONDS * MILLISECONDS)),
    fire = (Date.now() + delay) / MILLISECONDS - REFERENCE_DATE,
    words = new Uint32Array(CONTEXT_WORDS);
  words[CONTEXT_INFO] = context;
  const timer = await withBytes(host, new Uint8Array(words.buffer), (at) =>
    host.call(
      "_CFRunLoopTimerCreate",
      0,
      ...doubleWords(fire),
      ...doubleWords(0),
      0,
      0,
      gates.timer,
      at,
    ),
  );
  const mode = destination.mode || read32(host.runtime.cpu, host.data(DEFAULT_MODE));
  await host.call("_CFRunLoopAddTimer", destination.loop, timer, mode);
  await host.call("_CFRelease", timer);
}

/** Calls the listener's function, or its block, with what the notification is about. */
export async function callListener(
  host: ToolboxHost,
  destination: Destination,
  args: readonly number[],
): Promise<void> {
  const { cpu, callGuest } = host.runtime;
  if ("block" in destination) {
    // The listener may be disposed of while its block runs.
    const block = await host.call("__Block_copy", destination.block);
    try {
      await callGuest(read32(cpu, block + BLOCK_INVOKE_OFFSET), [block, ...args]);
    } finally {
      await host.call("__Block_release", block);
    }
  } else await callGuest(destination.proc, [destination.user, ...args]);
}

/** Keeps what a destination refers to, until `releaseDestination`. */
export async function retainDestination(
  host: ToolboxHost,
  destination: Destination,
): Promise<Destination> {
  if ("block" in destination) {
    await host.call("_dispatch_retain", destination.queue);
    return { ...destination, block: await host.call("__Block_copy", destination.block) };
  }
  const loop = destination.loop || (await host.call("_CFRunLoopGetCurrent"));
  for (const object of [loop, destination.mode]) if (object) await host.call("_CFRetain", object);
  return { ...destination, loop };
}
export async function releaseDestination(
  host: ToolboxHost,
  destination: Destination,
): Promise<void> {
  if ("block" in destination) {
    await host.call("__Block_release", destination.block);
    await host.call("_dispatch_release", destination.queue);
    return;
  }
  for (const object of [destination.loop, destination.mode])
    if (object) await host.call("_CFRelease", object);
}
