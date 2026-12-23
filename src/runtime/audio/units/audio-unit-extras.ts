import { read32, write32 } from "../../memory/guest-memory";
import type { GuestArguments } from "../../ios/objc/host";
import { AudioStatus, cutShort, withUnit } from "./audio-state";
import type { AudioImport, AudioRuntime, OutputUnit } from "./audio-state";
import { propertySize, UnitProperty } from "./audio-unit-properties";

const Info = { Property: 1, Scope: 2, Element: 3, Size: 4, Writable: 5 } as const;
const Listener = { Property: 1, Proc: 2, Ref: 3 } as const;
const Notify = { Proc: 1, Ref: 2 } as const;
/** kAudioUnitErr_InvalidParameter: RemoteIO has no parameters. */
const INVALID_PARAMETER = -10878;
export const RenderAction = { PreRender: 4, PostRender: 8 } as const;
type Watched = Pick<OutputUnit, "listeners" | "notifies">;
const READ_ONLY = new Set<number>([UnitProperty.IsRunning, UnitProperty.LastError]);

/** Calls the guest listeners of `property` on `id`, as Core Audio does after the value changes. */
export async function announceProperty(
  runtime: AudioRuntime,
  id: number,
  property: number,
  scope: number,
  element = 0,
): Promise<void> {
  const unit = runtime.units.get(id) ?? runtime.mixers.get(id);
  for (const { proc, ref } of unit?.listeners.filter((entry) => entry.property === property) ?? [])
    await runtime.callGuest(proc, [ref, id, property, scope, element]);
}

/** Runs the render notifies of `unit` before and after one render, as AudioUnitAddRenderNotify promises. */
export async function withRenderNotifies(
  runtime: AudioRuntime,
  unit: Pick<Watched, "notifies">,
  flags: number,
  args: readonly number[],
  render: () => Promise<void>,
): Promise<void> {
  const notify = async (action: number) => {
    const rendered = read32(runtime.cpu, flags);
    for (const { proc, ref } of [...unit.notifies]) {
      if (cutShort(runtime)) return;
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

const sameProc = (proc: number, ref: number) => (entry: { proc: number; ref: number }) =>
  entry.proc === proc && entry.ref === ref;

/** The calls that add or remove the property listeners and render notifies of any unit. */
export const watchers = {
  _AudioUnitAddPropertyListener: (unit: Watched, args: GuestArguments): number => {
    if (!args(Listener.Proc)) return AudioStatus.Parameter;
    unit.listeners.push({
      property: args(Listener.Property),
      proc: args(Listener.Proc),
      ref: args(Listener.Ref),
    });
    return 0;
  },
  _AudioUnitRemovePropertyListenerWithUserData: (unit: Watched, args: GuestArguments): number => {
    const matches = sameProc(args(Listener.Proc), args(Listener.Ref));
    unit.listeners = unit.listeners.filter(
      (entry) => entry.property !== args(Listener.Property) || !matches(entry),
    );
    return 0;
  },
  _AudioUnitAddRenderNotify: (unit: Watched, args: GuestArguments): number => {
    if (!args(Notify.Proc)) return AudioStatus.Parameter;
    unit.notifies.push({ proc: args(Notify.Proc), ref: args(Notify.Ref) });
    return 0;
  },
  _AudioUnitRemoveRenderNotify: (unit: Watched, args: GuestArguments): number => {
    const matches = sameProc(args(Notify.Proc), args(Notify.Ref));
    unit.notifies = unit.notifies.filter((entry) => !matches(entry));
    return 0;
  },
};

/** Property listeners, render notifies and the rest of the AudioUnit API around RemoteIO. */
export function unitExtras(runtime: AudioRuntime): Record<string, AudioImport> {
  return {
    _AudioUnitGetPropertyInfo: (args) => propertyInfo(runtime, args),
    ...Object.fromEntries(
      Object.entries(watchers).map(([name, watch]) => [
        name,
        (args: GuestArguments) => withUnit(runtime, args, (unit) => watch(unit, args)),
      ]),
    ),
    _AudioUnitGetParameter: (args) => withUnit(runtime, args, () => INVALID_PARAMETER),
    _AudioUnitSetParameter: (args) => withUnit(runtime, args, () => INVALID_PARAMETER),
    _AudioUnitReset: (args) => withUnit(runtime, args, () => 0),
  };
}
