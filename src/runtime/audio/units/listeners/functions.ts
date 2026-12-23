import { read32, write32 } from "../../../memory/guest-memory";
import type { GuestArguments } from "../../../ios/objc/host";
import { f32 } from "../../../ios/libc/float-words";
import type { ToolboxFunction, ToolboxFunctions, ToolboxHost } from "../../toolbox/host";
import { AudioStatus } from "../audio-state";
import type { AudioRuntime } from "../audio-state";
import { retainDestination } from "./delivery";
import type { Destination } from "./delivery";
import { EventType, Listener, sameSubscription } from "./listener";
import type { ListenerOptions, Subscription } from "./listener";
import { readTarget, targetWords } from "./parameters";
import type { Target } from "./parameters";
import { parameterValues } from "./values";

const FIRST_LISTENER = 0x7b10000;
const WORD_BYTES = 4;
const LoopArgument = { Proc: 0, User: 1, Loop: 2, Mode: 3, Interval: 4 } as const;
const QueueArgument = { Output: 0, Interval: 1 } as const;
const Subscribe = { Listener: 0, Object: 1, Target: 2 } as const;
const SetArgument = { Listener: 0, Object: 1, Target: 2, Value: 3, Offset: 4 } as const;
const TimerCallout = { Info: 1 } as const;
const Property = { Reference: 0, Unit: 1, Id: 2, Scope: 3, Element: 4 } as const;

class Listeners {
  readonly #open = new Map<number, Listener>();
  readonly #runtime: AudioRuntime;
  #next = FIRST_LISTENER;
  constructor(private readonly host: ToolboxHost) {
    this.#runtime = host.runtime;
  }

  async create(output: number, options: ListenerOptions): Promise<number> {
    const id = this.#next++,
      destination = await retainDestination(this.host, options.destination),
      deliver = (listener: number) => this.#open.get(listener)?.deliver();
    const gates = {
      timer: this.host.gate("AUListenerTimer", (args) => deliver(args(TimerCallout.Info))),
      work: this.host.gate("AUListenerWork", (args) => deliver(args(0))),
    };
    this.#open.set(id, new Listener(this.host, id, { ...options, destination }, gates));
    write32(this.#runtime.cpu, output, id);
    return 0;
  }
  async dispose(id: number): Promise<number> {
    const listener = this.#open.get(id);
    if (!listener) return AudioStatus.Parameter;
    this.#open.delete(id);
    for (const { type, target } of listener.subscriptions.splice(0))
      if (type === EventType.Property) this.#watch(id, target, false);
    await listener.close();
    return 0;
  }
  add(id: number, subscription: Subscription): number {
    const listener = this.#open.get(id);
    if (!listener) return AudioStatus.Parameter;
    if (listener.subscriptions.some((entry) => sameSubscription(entry, subscription))) return 0;
    if (subscription.type === EventType.Property && !this.#watch(id, subscription.target, true))
      return AudioStatus.Parameter;
    listener.subscriptions.push(subscription);
    return 0;
  }
  remove(id: number, subscription: Subscription): number {
    const listener = this.#open.get(id),
      index =
        listener?.subscriptions.findIndex((entry) => sameSubscription(entry, subscription)) ?? -1;
    if (!listener || index < 0) return AudioStatus.Parameter;
    listener.subscriptions.splice(index, 1);
    if (subscription.type === EventType.Property) this.#watch(id, subscription.target, false);
    return 0;
  }
  /** Tells every listener but the sender, whose given object, or all of them, caused the event. */
  async notify(sender: number, object: number, type: number, target: Target): Promise<number> {
    for (const [id, listener] of this.#open)
      await listener.post(type, target, id === sender ? object : undefined);
    return 0;
  }

  /** Starts or stops hearing of a property from its unit; false if there is no such unit. */
  #watch(id: number, { unit, id: property }: Target, on: boolean): boolean {
    const owner = this.#runtime.units.get(unit) ?? this.#runtime.mixers.get(unit);
    if (!owner) return false;
    const proc = this.host.gate("AUListenerProperty", (args) =>
      this.#open.get(args(Property.Reference))?.post(EventType.Property, {
        unit: args(Property.Unit),
        id: args(Property.Id),
        scope: args(Property.Scope),
        element: args(Property.Element),
      }),
    );
    const matches = (entry: { proc: number; ref: number; property: number }) =>
        entry.proc === proc && entry.ref === id && entry.property === property,
      still = this.#open
        .get(id)
        ?.subscriptions.some(
          ({ type, target }) =>
            type === EventType.Property && target.unit === unit && target.id === property,
        );
    if (on && !owner.listeners.some(matches)) owner.listeners.push({ property, proc, ref: id });
    if (!on && !still) owner.listeners = owner.listeners.filter((entry) => !matches(entry));
    return true;
  }
}

const loopDestination = (args: GuestArguments): Destination => ({
  proc: args(LoopArgument.Proc),
  user: args(LoopArgument.User),
  loop: args(LoopArgument.Loop),
  mode: args(LoopArgument.Mode),
});

function creation(listeners: Listeners): ToolboxFunctions {
  const onLoop =
    (events: boolean): ToolboxFunction =>
    (args) => {
      const after = LoopArgument.Interval + 1,
        output = args(events ? after + 1 : after);
      if (!output || !args(LoopArgument.Proc)) return AudioStatus.Parameter;
      return listeners.create(output, {
        events,
        interval: f32(args, LoopArgument.Interval),
        granularity: events ? f32(args, after) : 0,
        destination: loopDestination(args),
      });
    };
  const onQueue =
    (events: boolean): ToolboxFunction =>
    (args) => {
      const after = QueueArgument.Interval + 1,
        queue = args(events ? after + 1 : after),
        block = args(events ? after + 1 + 1 : after + 1),
        output = args(QueueArgument.Output);
      if (!output || !queue || !block) return AudioStatus.Parameter;
      return listeners.create(output, {
        events,
        interval: f32(args, QueueArgument.Interval),
        granularity: events ? f32(args, after) : 0,
        destination: { block, queue },
      });
    };
  return {
    _AUListenerCreate: onLoop(false),
    _AUEventListenerCreate: onLoop(true),
    _AUListenerCreateWithDispatchQueue: onQueue(false),
    _AUEventListenerCreateWithDispatchQueue: onQueue(true),
    _AUListenerDispose: (args) => listeners.dispose(args(0)),
  };
}

/** AUEventListener.h: listeners of audio unit parameters and properties. */
export function listenerFunctions(host: ToolboxHost): ToolboxFunctions {
  const { cpu } = host.runtime,
    listeners = new Listeners(host);
  /** Reads the listener, object and AudioUnitParameter or AudioUnitEvent of a call. */
  const about =
    (
      event: boolean,
      run: (id: number, subscription: Subscription) => number | Promise<number>,
    ): ToolboxFunction =>
    (args) => {
      const at = args(Subscribe.Target);
      if (!at) return AudioStatus.Parameter;
      return run(args(Subscribe.Listener), {
        type: event ? read32(cpu, at) : EventType.Value,
        object: args(Subscribe.Object),
        target: readTarget(cpu, event ? at + WORD_BYTES : at),
      });
    };
  const notify = (id: number, { object, type, target }: Subscription) =>
    listeners.notify(id, object, type, target);
  return {
    ...creation(listeners),
    ...parameterValues(host),
    _AUListenerAddParameter: about(false, (id, entry) => listeners.add(id, entry)),
    _AUListenerRemoveParameter: about(false, (id, entry) => listeners.remove(id, entry)),
    _AUEventListenerAddEventType: about(true, (id, entry) => listeners.add(id, entry)),
    _AUEventListenerRemoveEventType: about(true, (id, entry) => listeners.remove(id, entry)),
    _AUParameterListenerNotify: about(false, notify),
    _AUEventListenerNotify: about(true, notify),
    _AUParameterSet: async (args) => {
      if (!args(SetArgument.Target)) return AudioStatus.Parameter;
      const [sender, object] = [args(SetArgument.Listener), args(SetArgument.Object)],
        target = readTarget(cpu, args(SetArgument.Target)),
        set = [...targetWords(target), args(SetArgument.Value), args(SetArgument.Offset)];
      const status = await host.call("_AudioUnitSetParameter", ...set);
      return status || listeners.notify(sender, object, EventType.Value, target);
    },
  };
}
