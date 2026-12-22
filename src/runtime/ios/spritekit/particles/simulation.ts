import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import { HALF } from "../constants";
import { toRoot } from "../nodes/geometry";
import { Matrix } from "../nodes/matrix";
import { newSprite, NodeState, type SpriteContent } from "../nodes/node-state";
import type { EmitterContent, EmitterFloat, EmitterSequence } from "./emitter";

/** A sprite without an SKNode, so actions and drawing treat it like any other. */
export interface Particle {
  readonly node: NodeState;
  readonly sprite: SpriteContent;
  /** Points per second. */
  vx: number;
  vy: number;
  age: number;
  life: number;
  /** What the emitter's transform multiplies the particle's scale by. */
  scale: number;
}
const COLOR_RANGES = [
  "particleColorRedRange",
  "particleColorGreenRange",
  "particleColorBlueRange",
  "particleColorAlphaRange",
] as const;
const COLOR_SPEEDS = [
  "particleColorRedSpeed",
  "particleColorGreenSpeed",
  "particleColorBlueSpeed",
  "particleColorAlphaSpeed",
] as const;
const unit = (value: number) => Math.min(1, Math.max(0, value));
/** A value that varies by half of its range up and down. */
const vary = (value: number, range: number) => value + (Math.random() - HALF) * range;

/** Values sampled from a sequence, reused for every particle. */
const sampled: number[] = [];
function sample({ sequences }: EmitterContent, name: EmitterSequence, at: number): boolean {
  return sequences[name]?.keyframes.sample(at, sampled) ?? false;
}
function setColor(sprite: SpriteContent, values: readonly number[]): void {
  const { color } = sprite;
  for (const channel of color.keys()) color[channel] = unit(values[channel] ?? 0);
}

/** Applies what an emitter's keyframe sequences say about a particle's age. */
function followSequences(content: EmitterContent, particle: Particle): void {
  const { node, sprite, age, life } = particle,
    at = life > 0 ? age / life : 0;
  if (sample(content, "particleColorSequence", at)) setColor(sprite, sampled);
  if (sample(content, "particleColorBlendFactorSequence", at))
    sprite.blendFactor = unit(sampled[0] ?? 0);
  if (sample(content, "particleAlphaSequence", at)) node.alpha = unit(sampled[0] ?? 1);
  if (sample(content, "particleScaleSequence", at))
    node.xScale = node.yScale = Math.max(0, sampled[0] ?? 1) * particle.scale;
}

/** Moves a particle on by some seconds. */
export function moveParticle(content: EmitterContent, particle: Particle, seconds: number): void {
  const { settings, sequences } = content,
    { node, sprite } = particle,
    { xAcceleration, yAcceleration } = settings;
  particle.age += seconds;
  node.x += (particle.vx + xAcceleration * seconds * HALF) * seconds;
  node.y += (particle.vy + yAcceleration * seconds * HALF) * seconds;
  particle.vx += xAcceleration * seconds;
  particle.vy += yAcceleration * seconds;
  node.rotation += settings.particleRotationSpeed * seconds;
  node.z += settings.particleZPositionSpeed * seconds;
  const { particleAlphaSpeed, particleScaleSpeed, particleColorBlendFactorSpeed } = settings;
  if (particleAlphaSpeed) node.alpha = unit(node.alpha + particleAlphaSpeed * seconds);
  if (particleScaleSpeed)
    node.xScale = node.yScale = Math.max(
      0,
      node.xScale + particleScaleSpeed * seconds * particle.scale,
    );
  if (particleColorBlendFactorSpeed)
    sprite.blendFactor = unit(sprite.blendFactor + particleColorBlendFactorSpeed * seconds);
  if (!sequences.particleColorSequence)
    for (const [channel, name] of COLOR_SPEEDS.entries()) {
      const speed = settings[name];
      if (speed) sprite.color[channel] = unit((sprite.color[channel] ?? 0) + speed * seconds);
    }
  followSequences(content, particle);
}

/** The transform from an emitter to the node its particles belong to. */
function toTarget(node: NodeState, target: NodeState): Matrix | undefined {
  const inverse = new Matrix().invert(toRoot(target));
  return inverse && toRoot(node).within(inverse);
}
/** Seconds a new particle has to live. */
export const newLifetime = ({ settings }: EmitterContent): number =>
  Math.max(0, vary(settings.particleLifetime, settings.particleLifetimeRange));

/** Gives a particle, which may have been used before, the values it starts with. */
export function startParticle(node: NodeState, content: EmitterContent, particle: Particle): void {
  const { settings, start, startRange, size, skin, color, blendMode, target } = content,
    { node: own, sprite } = particle;
  const varied = (name: EmitterFloat, range: EmitterFloat) => vary(settings[name], settings[range]);
  const angle = varied("emissionAngle", "emissionAngleRange"),
    speed = varied("particleSpeed", "particleSpeedRange");
  own.x = vary(start[0], startRange[0]);
  own.y = vary(start[1], startRange[1]);
  particle.vx = Math.cos(angle) * speed;
  particle.vy = Math.sin(angle) * speed;
  particle.age = 0;
  particle.scale = 1;
  own.rotation = varied("particleRotation", "particleRotationRange");
  own.xScale = own.yScale = Math.max(0, varied("particleScale", "particleScaleRange"));
  own.alpha = unit(varied("particleAlpha", "particleAlphaRange"));
  own.z = varied("particleZPosition", "particleZPositionRange");
  own.hidden = false;
  [sprite.width, sprite.height] = size;
  if (!sprite.width && !sprite.height && skin?.image) {
    sprite.width = skin.image.width;
    sprite.height = skin.image.height;
  }
  sprite.skin = skin;
  sprite.blendMode = blendMode;
  sprite.blendFactor = unit(varied("particleColorBlendFactor", "particleColorBlendFactorRange"));
  setColor(
    sprite,
    color.map((value, channel) => {
      const range = COLOR_RANGES[channel];
      return range ? vary(value, settings[range]) : value;
    }),
  );
  if (target) moveToTarget(node, target, particle);
  followSequences(content, particle);
}
function moveToTarget(node: NodeState, target: NodeState, particle: Particle): void {
  const matrix = toTarget(node, target);
  if (!matrix) return;
  const { a, b, c, d } = matrix,
    { node: own, vx, vy } = particle,
    { x, y } = own;
  own.x = matrix.mapX(x, y);
  own.y = matrix.mapY(x, y);
  particle.vx = a * vx + c * vy;
  particle.vy = b * vx + d * vy;
  particle.scale = Math.hypot(a, b);
  own.rotation += Math.atan2(b, a);
  own.xScale = own.yScale = own.xScale * particle.scale;
}
export function newParticle(): Particle {
  const sprite = newSprite(),
    color: RGBA = [0, 0, 0, 0];
  sprite.color = color;
  return { node: new NodeState(0, sprite), sprite, vx: 0, vy: 0, age: 0, life: 0, scale: 1 };
}
