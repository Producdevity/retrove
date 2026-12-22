import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import type { NodeState } from "../nodes/node-state";
import type { EmitterContent, EmitterFloat } from "../particles/emitter";
import type { SkCoder } from "./coder";

/*
 * The private keys SpriteKit itself uses, as found in the emitter files that Xcode makes.
 * Versions differ, so an unknown key is ignored and a missing one leaves the default.
 */
const NODE_NUMBERS = [
  ["_xScale", "xScale"],
  ["_yScale", "yScale"],
  ["_zRotation", "rotation"],
  ["_zPosition", "z"],
  ["_opacity", "alpha"],
] as const;
const NODE_FLAGS = [
  ["_hidden", "hidden"],
  ["_paused", "paused"],
] as const;

const EMITTER_KEYS = {
  _birthrate: "particleBirthRate",
  _lifetime: "particleLifetime",
  _lifetimeVariance: "particleLifetimeRange",
  _startSpeed: "particleSpeed",
  _startSpeedVariance: "particleSpeedRange",
  _emissionAngle: "emissionAngle",
  _emissionAngleVariance: "emissionAngleRange",
  _startZPosition: "particleZPosition",
  _startZPositionVariance: "particleZPositionRange",
  _zPositionSpeed: "particleZPositionSpeed",
  _startRotation: "particleRotation",
  _startRotationVariance: "particleRotationRange",
  _rotationSpeed: "particleRotationSpeed",
  _startScale: "particleScale",
  _startScaleVariance: "particleScaleRange",
  _scaleSpeed: "particleScaleSpeed",
  _startOpacity: "particleAlpha",
  _startOpacityVariance: "particleAlphaRange",
  _opacitySpeed: "particleAlphaSpeed",
  _startColorMix: "particleColorBlendFactor",
  _startColorBlendVariance: "particleColorBlendFactorRange",
  _colorBlendSpeed: "particleColorBlendFactorSpeed",
  _startColorVarianceR: "particleColorRedRange",
  _startColorVarianceG: "particleColorGreenRange",
  _startColorVarianceB: "particleColorBlueRange",
  _startColorVarianceA: "particleColorAlphaRange",
  _colorSpeedR: "particleColorRedSpeed",
  _colorSpeedG: "particleColorGreenSpeed",
  _colorSpeedB: "particleColorBlueSpeed",
  _colorSpeedA: "particleColorAlphaSpeed",
} as const satisfies Record<string, EmitterFloat>;
const EMITTER_PAIRS = [
  ["_startPosition", "start"],
  ["_startPositionVariance", "startRange"],
  ["_startSize", "size"],
] as const;
const COLOR_KEYS = ["_startColorR", "_startColorG", "_startColorB", "_startColorA"] as const;
/** Object keys of an emitter and the setters that take the objects. */
const EMITTER_OBJECTS = [
  ["_particleTexture", "setParticleTexture:"],
  ["_particleAction", "setParticleAction:"],
  ["_target", "setTargetNode:"],
  ["_particleColorSequence", "setParticleColorSequence:"],
  ["_particleColorBlendFactorSequence", "setParticleColorBlendFactorSequence:"],
  ["_particleAlphaSequence", "setParticleAlphaSequence:"],
  ["_particleScaleSequence", "setParticleScaleSequence:"],
] as const;

/** Restores the plain values every node has. */
export async function restoreXcodeNode(node: NodeState, coder: SkCoder): Promise<void> {
  node.name = (await coder.text("_name")) ?? node.name;
  [node.x, node.y] = (await coder.point("_position")) ?? [node.x, node.y];
  for (const [key, field] of NODE_NUMBERS) node[field] = (await coder.number(key)) ?? node[field];
  for (const [key, field] of NODE_FLAGS)
    node[field] = Boolean((await coder.number(key)) ?? node[field]);
  for (const key of ["_actions", "_keyedActions"])
    if (await coder.count(key))
      throw new Error("Running SKActions in an .sks file are not supported");
}
/** Restores the plain values of an emitter. */
export async function restoreXcodeEmitter(emitter: EmitterContent, coder: SkCoder): Promise<void> {
  const { settings } = emitter;
  for (const [key, name] of Object.entries(EMITTER_KEYS))
    settings[name] = (await coder.number(key)) ?? settings[name];
  const acceleration = await coder.point("_acceleration");
  if (acceleration) [settings.xAcceleration, settings.yAcceleration] = acceleration;
  for (const [key, field] of EMITTER_PAIRS)
    emitter[field] = (await coder.point(key)) ?? emitter[field];
  const color: RGBA = [...emitter.color];
  for (const [channel, key] of COLOR_KEYS.entries())
    color[channel] = (await coder.number(key)) ?? color[channel] ?? 0;
  emitter.color = color;
  emitter.limit = (await coder.number("_numParticlesToEmit")) ?? emitter.limit;
  emitter.blendMode = (await coder.number("_particleBlendMode")) ?? emitter.blendMode;
}
/** The objects an emitter refers to, by the setters that take them. */
export async function xcodeEmitterObjects(coder: SkCoder): Promise<Record<string, number>> {
  const objects: Record<string, number> = {};
  for (const [key, setter] of EMITTER_OBJECTS) objects[setter] = await coder.object(key);
  return objects;
}
