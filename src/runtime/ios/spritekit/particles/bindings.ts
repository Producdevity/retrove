import { doubleFromBits } from "../../abi/scalars";
import { SkClass } from "../constants";
import { Properties, type SkHost } from "../host";
import { contentOf } from "../nodes/node-state";
import type { NodeStore } from "../nodes/store";
import type { TextureStore } from "../textures/store";
import {
  EMITTER_FLOATS,
  EMITTER_SEQUENCES,
  type EmitterContent,
  type EmitterFloat,
} from "./emitter";
import type { Emitters } from "./emitters";
import type { KeyframeStore } from "./keyframe-bindings";

const CLASS = SkClass.Emitter;
const PAIR = 2;
const isFloat = (name: string): name is EmitterFloat => name in EMITTER_FLOATS;

function installValues(properties: Properties<EmitterContent>): void {
  for (const name of Object.keys(EMITTER_FLOATS).filter(isFloat))
    properties.float(
      name,
      ({ settings }) => settings[name],
      ({ settings }, value) => {
        settings[name] = value;
      },
    );
  for (const [name, field] of [
    ["particlePosition", "start"],
    ["particlePositionRange", "startRange"],
    ["particleSize", "size"],
  ] as const)
    properties.floats(
      name,
      PAIR,
      (emitter) => emitter[field],
      (emitter, [x = 0, y = 0]) => {
        emitter[field] = [x, y];
      },
    );
  for (const [name, field] of [
    ["particleBlendMode", "blendMode"],
    ["numParticlesToEmit", "limit"],
  ] as const)
    properties.integer(
      name,
      (emitter) => emitter[field],
      (emitter, value) => {
        emitter[field] = value;
      },
    );
  properties.color(
    "particleColor",
    (emitter) => emitter.color,
    (emitter, color) => {
      emitter.color = color;
    },
  );
}

/** SKEmitterNode. */
export function installEmitters(
  host: SkHost,
  store: NodeStore,
  textures: TextureStore,
  keyframes: KeyframeStore,
  emitters: Emitters,
): void {
  const emitterOf = (self: number) => contentOf(store.of(self), "emitter");
  const properties = new Properties<EmitterContent>(host, CLASS, emitterOf);
  installValues(properties);
  /** Keeps a retained object in place of another. */
  const replace = async (previous: number, next: number, set: () => void) => {
    if (next) host.retain(next);
    set();
    if (previous) await host.release(previous);
  };
  properties.method("particleTexture", (self) => emitterOf(self).texture);
  properties.method("setParticleTexture:", async (self, args) => {
    const emitter = emitterOf(self),
      skin = args(0) ? textures.of(args(0)) : undefined;
    if (skin) await textures.load(skin);
    await replace(emitter.texture, args(0), () => {
      emitter.texture = args(0);
      emitter.skin = skin;
    });
  });
  properties.method("particleAction", (self) => emitterOf(self).action);
  properties.method("setParticleAction:", (self, args) => {
    const emitter = emitterOf(self);
    return replace(emitter.action, args(0), () => {
      emitter.action = args(0);
    });
  });
  for (const name of EMITTER_SEQUENCES) {
    properties.method(name, (self) => emitterOf(self).sequences[name]?.pointer ?? 0);
    const setter = `set${name.slice(0, 1).toUpperCase()}${name.slice(1)}:`;
    properties.method(setter, (self, args) => {
      const { sequences } = emitterOf(self),
        pointer = args(0);
      return replace(sequences[name]?.pointer ?? 0, pointer, () => {
        if (pointer) sequences[name] = { pointer, keyframes: keyframes.of(pointer) };
        else delete sequences[name];
      });
    });
  }
  properties.method("targetNode", (self) => {
    const { target } = emitterOf(self);
    return target && store.peek(target.pointer) === target ? target.pointer : 0;
  });
  properties.method("setTargetNode:", (self, args) => {
    emitterOf(self).target = store.optional(args(0));
  });
  properties.method("resetSimulation", (self) => emitters.reset(emitterOf(self)));
  properties.method("advanceSimulationTime:", (self, args) =>
    emitters.advance(store.of(self), doubleFromBits(args(0), args(1))),
  );
}
