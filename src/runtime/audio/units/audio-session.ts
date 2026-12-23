import { write32 } from "../../memory/guest-memory";
import { AudioStatus, SessionStatus } from "./audio-state";
import type { AudioImport, AudioRuntime } from "./audio-state";
import { sessionControl } from "./session-control";
import type { SessionControl } from "./session-control";
import {
  getSessionProperty,
  LISTENABLE,
  sessionPropertySize,
  setSessionProperty,
} from "./session-properties";
import { SessionProperty } from "./session-model";

const WORD_BYTES = 4;
const ROUTE_CHANGE_REASON = 4;
const NOTIFY_OTHERS_ON_DEACTIVATION = 1;
const Initialize = { Callback: 2, Ref: 3 } as const;
const Listener = { Property: 0, Callback: 1, Ref: 2 } as const;
const Event = { Interruption: 1, Resumed: 0 } as const;

interface SessionListener {
  property: number;
  callback: number;
  ref: number;
}
type SessionEvent = { interruption: number } | { property: number };
interface AudioSessionHost {
  audioSessionNotification(name: string, key: string, value: number): Promise<unknown>;
  audioReasonDictionary(name: string, value: number): number | Promise<number>;
}

async function deliver(
  runtime: AudioRuntime,
  listeners: ReadonlyMap<string, SessionListener>,
  host: AudioSessionHost,
  event: SessionEvent,
): Promise<void> {
  const { session } = runtime;
  const { callGuest, heap, cpu } = runtime;
  if ("interruption" in event) {
    const { resuming } = session;
    session.resuming = event.interruption === Event.Resumed;
    try {
      if (session.interruptionCallback)
        await callGuest(session.interruptionCallback, [session.ref, event.interruption]);
    } finally {
      session.resuming = resuming;
    }
    await host.audioSessionNotification(
      "AVAudioSessionInterruptionNotification",
      "AVAudioSessionInterruptionTypeKey",
      event.interruption,
    );
    return;
  }
  const route = event.property === SessionProperty.RouteChange;
  let slot = 0;
  try {
    if (route) {
      await host.audioSessionNotification(
        "AVAudioSessionRouteChangeNotification",
        "AVAudioSessionRouteChangeReasonKey",
        0,
      );
      const legacy = await host.audioReasonDictionary("OutputDeviceDidChange_Reason", 0);
      slot = heap.alloc(WORD_BYTES);
      write32(cpu, slot, legacy);
    }
    for (const listener of listeners.values())
      if (listener.property === event.property)
        await callGuest(listener.callback, [
          listener.ref,
          event.property,
          route ? ROUTE_CHANGE_REASON : 0,
          slot,
        ]);
  } finally {
    if (slot) heap.free(slot);
  }
}

const listenerKey = ({ property, callback, ref }: SessionListener) =>
  [property, callback, ref].join("/");

type Ready = (action: () => number) => number;

function listenerImports(
  listeners: Map<string, SessionListener>,
  ready: Ready,
): Record<string, AudioImport> {
  return {
    _AudioSessionAddPropertyListener: (args) => {
      const listener = {
        property: args(Listener.Property),
        callback: args(Listener.Callback),
        ref: args(Listener.Ref),
      };
      if (!listener.callback) return AudioStatus.Parameter;
      if (!LISTENABLE.has(listener.property)) return SessionStatus.BadProperty;
      return ready(() => {
        listeners.set(listenerKey(listener), listener);
        return 0;
      });
    },
    _AudioSessionRemovePropertyListenerWithUserData: (args) =>
      ready(() => {
        const listener = {
          property: args(Listener.Property),
          callback: args(Listener.Callback),
          ref: args(Listener.Ref),
        };
        if (!LISTENABLE.has(listener.property)) return SessionStatus.BadProperty;
        listeners.delete(listenerKey(listener));
        return 0;
      }),
    _AudioSessionRemovePropertyListener: (args) =>
      ready(() => {
        if (!LISTENABLE.has(args(0))) return SessionStatus.BadProperty;
        for (const [key, listener] of listeners)
          if (listener.property === args(0)) listeners.delete(key);
        return 0;
      }),
  };
}

export function audioSession(
  runtime: AudioRuntime,
  control: SessionControl = sessionControl(runtime),
) {
  const { session } = runtime;
  const events: SessionEvent[] = [],
    listeners = new Map<string, SessionListener>();
  let observed: AudioContext | undefined,
    interrupted = false,
    routeListening = false;
  const onState = () => {
    const state: string | undefined = observed?.state;
    if (state === "interrupted" && !interrupted) {
      interrupted = true;
      events.push({ interruption: Event.Interruption });
    }
    if (state === "running" && interrupted) {
      interrupted = false;
      events.push({ interruption: Event.Resumed });
    }
    if (state === "closed") events.push({ property: SessionProperty.ServerDied });
  };
  const onRoute = () => events.push({ property: SessionProperty.RouteChange });
  function observe(): void {
    observed ??= runtime.getAudioContext() ?? undefined;
    observed?.addEventListener?.("statechange", onState);
    if (!routeListening) {
      globalThis.navigator?.mediaDevices?.addEventListener?.("devicechange", onRoute);
      routeListening = true;
    }
  }
  const ready: Ready = (action) => (session.ready ? action() : SessionStatus.NotInitialized);
  const setActive = (enabled: boolean, flags: number): number =>
    ready(() =>
      flags & ~NOTIFY_OTHERS_ON_DEACTIVATION ? AudioStatus.Parameter : control.setActive(enabled),
    );
  const funcs: Record<string, AudioImport> = {
    _AudioSessionInitialize: (args) => {
      if (session.ready) return SessionStatus.Initialized;
      session.ready = true;
      session.interruptionCallback = args(Initialize.Callback);
      session.ref = args(Initialize.Ref);
      observe();
      return 0;
    },
    _AudioSessionSetProperty: (args) => setSessionProperty(runtime, control, args),
    _AudioSessionGetProperty: (args) => getSessionProperty(runtime, control, args),
    _AudioSessionGetPropertySize: (args) =>
      ready(() => {
        const size = sessionPropertySize(args(0));
        if (size === undefined) return SessionStatus.BadProperty;
        if (!args(1)) return AudioStatus.Parameter;
        write32(runtime.cpu, args(1), size);
        return 0;
      }),
    ...listenerImports(listeners, ready),
    _AudioSessionSetActive: (args) => setActive(!!args(0), 0),
    _AudioSessionSetActiveWithFlags: (args) => setActive(!!args(0), args(1)),
  };
  const sendAll = async (host: AudioSessionHost): Promise<void> => {
    // A listener that runs the loop again gets the next events there.
    for (let event = events.shift(); event; event = events.shift())
      await deliver(runtime, listeners, host, event);
  };
  return {
    funcs,
    control,
    ready: () => events.length > 0,
    pump: (host: AudioSessionHost) => (events.length ? sendAll(host) : undefined),
    close(): void {
      observed?.removeEventListener?.("statechange", onState);
      if (routeListening)
        globalThis.navigator?.mediaDevices?.removeEventListener?.("devicechange", onRoute);
      listeners.clear();
    },
  };
}
