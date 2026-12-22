import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { BlendMode } from "../constants";
import type { NodeState } from "../nodes/node-state";
import type { TextureState } from "../textures/store";
import type { Keyframes } from "./keyframes";
import type { Particle } from "./simulation";

/** The CGFloat properties of an SKEmitterNode by the names the app uses, with their defaults. */
export const EMITTER_FLOATS = {
  particleBirthRate: 0,
  particleLifetime: 0,
  particleLifetimeRange: 0,
  particleSpeed: 0,
  particleSpeedRange: 0,
  emissionAngle: 0,
  emissionAngleRange: 0,
  xAcceleration: 0,
  yAcceleration: 0,
  particleZPosition: 0,
  particleZPositionRange: 0,
  particleZPositionSpeed: 0,
  particleRotation: 0,
  particleRotationRange: 0,
  particleRotationSpeed: 0,
  particleScale: 1,
  particleScaleRange: 0,
  particleScaleSpeed: 0,
  particleAlpha: 1,
  particleAlphaRange: 0,
  particleAlphaSpeed: 0,
  particleColorBlendFactor: 0,
  particleColorBlendFactorRange: 0,
  particleColorBlendFactorSpeed: 0,
  particleColorRedRange: 0,
  particleColorGreenRange: 0,
  particleColorBlueRange: 0,
  particleColorAlphaRange: 0,
  particleColorRedSpeed: 0,
  particleColorGreenSpeed: 0,
  particleColorBlueSpeed: 0,
  particleColorAlphaSpeed: 0,
};
export type EmitterFloat = keyof typeof EMITTER_FLOATS;
export const EMITTER_SEQUENCES = [
  "particleColorSequence",
  "particleColorBlendFactorSequence",
  "particleAlphaSequence",
  "particleScaleSequence",
] as const;
export type EmitterSequence = (typeof EMITTER_SEQUENCES)[number];

/** What an SKEmitterNode keeps beside its node state. */
export class EmitterContent {
  readonly kind = "emitter";
  settings: Record<EmitterFloat, number> = { ...EMITTER_FLOATS };
  color: RGBA = [0, 0, 0, 0];
  blendMode: number = BlendMode.Alpha;
  /** How many particles to make in all; 0 never stops. */
  limit = 0;
  /** Where particles start, and by how much that varies. */
  start: [number, number] = [0, 0];
  startRange: [number, number] = [0, 0];
  size: [number, number] = [0, 0];

  /** The retained SKTexture, or nil. */
  texture = 0;
  skin: TextureState | undefined;
  /** The retained SKAction new particles run, or nil. */
  action = 0;
  /** Retained SKKeyframeSequences, which take the place of the settings for the same value. */
  readonly sequences: Partial<Record<EmitterSequence, SequenceUse>> = {};
  /** The node particles belong to once they are born, which is not retained. */
  target: NodeState | undefined;

  /** From the oldest to the newest. */
  readonly particles: Particle[] = [];
  /** Made since the simulation started. */
  made = 0;
  /** The part of the next particle that is already due. */
  due = 0;
}
export interface SequenceUse {
  readonly pointer: number;
  readonly keyframes: Keyframes;
}
