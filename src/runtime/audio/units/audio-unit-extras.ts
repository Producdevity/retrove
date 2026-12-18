import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../../ios/objc/host";
import { AudioStatus, withUnit } from "./audio-state";
import type { AudioImport, AudioRuntime, OutputUnit } from "./audio-state";
import { propertySize, UnitProperty } from "./audio-unit-properties";

const Info = { Property: 1, Scope: 2, Element: 3, Size: 4, Writable: 5 } as const;
const Listener = { Property: 1, Proc: 2, Ref: 3 } as const;
const Notify = { Proc: 1, Ref: 2 } as const;
/** kAudioUnitErr_InvalidParameter: RemoteIO has no parameters. */
const INVALID_PARAMETER = -10878;
export const RenderAction = { PreRender: 4, PostRender: 8 } as const;
const READ_ONLY = new Set<number>([UnitProperty.IsRunning]);

/** Calls the guest listeners of `property` on `id`, as Core Audio does after the value changes. */
export async function announceProperty(
  runtime: AudioRuntime,
  id: number,
  property: number,
  scope: number,
): Promise<void> {
  const listeners = runtime.units.get(id)?.listeners.filter((entry) => entry.property === property);
  for (const { proc, ref } of listeners ?? [])
    await runtime.callGuest(proc, [ref, id, property, scope, 0]);
}

/** Runs the render notifies of `unit` before and after one render, as AudioUnitAddRenderNotify promises. */
export async function withRenderNotifies(
  runtime: AudioRuntime,
  unit: OutputUnit,
  flags: number,
  args: readonly number[],
  render: () => Promise<void>,
): Promise<void> {
  const notify = async (action: number) => {
    const rendered = read32(runtime.cpu, flags);
    for (const { proc, ref } of [...unit.notifies]) {
      write32(runtime.cpu, flags, rendered | action);
      await runtime.callGuest(proc, [ref, flags, ...args]);
    }
    write32(runtime.cpu, flags, rendered);
  };
  await notify(RenderAction.PreRender);
  await render();
  await notify(RenderAction.PostRender);
}

function propertyInfo(runtime: AudioRuntime, args: GuestArguments): number {
  return withUnit(runtime, args, () => {
    if (args(Info.Element) !== 0) return AudioStatus.BadElement;
    const property = args(Info.Property),
      size = propertySize(property, args(Info.Scope));
    if (size < 0) return size;
    if (args(Info.Size)) write32(runtime.cpu, args(Info.Size), size);
    if (args(Info.Writable))
      write32(runtime.cpu, args(Info.Writable), Number(!READ_ONLY.has(property)));
    return 0;
  });
}

/** Property listeners, render notifies and the rest of the AudioUnit API around RemoteIO. */
export function unitExtras(runtime: AudioRuntime): Record<string, AudioImport> {
  const sameProc = (proc: number, ref: number) => (entry: { proc: number; ref: number }) =>
    entry.proc === proc && entry.ref === ref;
  return {
    _AudioUnitGetPropertyInfo: (args) => propertyInfo(runtime, args),
    _AudioUnitAddPropertyListener: (args) =>
      withUnit(runtime, args, (unit) => {
        if (!args(Listener.Proc)) return AudioStatus.Parameter;
        unit.listeners.push({
          property: args(Listener.Property),
          proc: args(Listener.Proc),
          ref: args(Listener.Ref),
        });
        return 0;
      }),
    _AudioUnitRemovePropertyListenerWithUserData: (args) =>
      withUnit(runtime, args, (unit) => {
        const matches = sameProc(args(Listener.Proc), args(Listener.Ref));
        unit.listeners = unit.listeners.filter(
          (entry) => entry.property !== args(Listener.Property) || !matches(entry),
        );
        return 0;
      }),
    _AudioUnitAddRenderNotify: (args) =>
      withUnit(runtime, args, (unit) => {
        if (!args(Notify.Proc)) return AudioStatus.Parameter;
        unit.notifies.push({ proc: args(Notify.Proc), ref: args(Notify.Ref) });
        return 0;
      }),
    _AudioUnitRemoveRenderNotify: (args) =>
      withUnit(runtime, args, (unit) => {
        unit.notifies = unit.notifies.filter(
          (entry) => !sameProc(args(Notify.Proc), args(Notify.Ref))(entry),
        );
        return 0;
      }),
    _AudioUnitGetParameter: (args) => withUnit(runtime, args, () => INVALID_PARAMETER),
    _AudioUnitSetParameter: (args) => withUnit(runtime, args, () => INVALID_PARAMETER),
    _AudioUnitReset: (args) => withUnit(runtime, args, () => 0),
  };
}
