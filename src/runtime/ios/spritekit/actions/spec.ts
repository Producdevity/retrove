import type { RGBA } from "../../../graphics/core-graphics/colors/model";
import type { Segment } from "../../../graphics/core-graphics/paths";

/** The properties of an SKAction that can change after it is made. */
export interface Timed {
  duration: number;
  speed: number;
  /** An SKActionTimingMode. */
  timing: number;
}
export const Animated = {
  X: "x",
  Y: "y",
  Rotation: "rotation",
  XScale: "xScale",
  YScale: "yScale",
  Alpha: "alpha",
  Speed: "speed",
  Width: "width",
  Height: "height",
} as const;
export type AnimatedName = (typeof Animated)[keyof typeof Animated];
export interface Change {
  readonly name: AnimatedName;
  /** The amount to add, the factor to scale by, or the value to reach. */
  readonly amount: number;
  readonly mode: "by" | "times" | "to" | "shortest";
  /** The value the reversed action reaches, for the few absolute changes that have a reverse. */
  readonly back?: number;
}
/** What an SKAction does. Specs are data: running one never changes it. */
export type ActionBody =
  | { readonly kind: "change"; readonly changes: readonly Change[] }
  | { readonly kind: "idle"; readonly range: number }
  | {
      readonly kind: "colorize";
      /** Undefined changes only the blend factor. */
      readonly color: Readonly<RGBA> | undefined;
      readonly blendFactor: number;
    }
  | {
      readonly kind: "path";
      readonly segments: readonly Segment[];
      readonly offset: boolean;
      readonly orient: boolean;
      readonly backwards: boolean;
    }
  | {
      readonly kind: "textures";
      readonly textures: readonly number[];
      readonly resize: boolean;
      readonly restore: boolean;
    }
  | { readonly kind: "texture"; readonly texture: number; readonly resize: boolean }
  | { readonly kind: "custom"; readonly block: number }
  | { readonly kind: "block"; readonly block: number; readonly queue: number }
  | { readonly kind: "perform"; readonly selector: string; readonly target: number }
  | { readonly kind: "remove" }
  | {
      readonly kind: "child";
      readonly action: ActionSpec;
      /** The SKAction that `action` came from. */
      readonly source: number;
      readonly name: string;
    }
  | { readonly kind: "sound"; readonly file: string; readonly wait: boolean }
  | { readonly kind: "sequence" | "group"; readonly actions: readonly ActionSpec[] }
  | { readonly kind: "repeat"; readonly action: ActionSpec; readonly count: number };
export interface ActionSpec extends Timed {
  readonly body: ActionBody;
}

export function makeSpec(body: ActionBody, duration = 0): ActionSpec {
  return { body, duration: Math.max(0, duration), speed: 1, timing: 0 };
}
/** A copy that later changes to the original's speed, duration or timing do not reach. */
export function copySpec(spec: ActionSpec): ActionSpec {
  return { ...spec, body: mapInner(spec.body, copySpec) };
}
function mapInner(body: ActionBody, map: (spec: ActionSpec) => ActionSpec): ActionBody {
  switch (body.kind) {
    case "sequence":
    case "group":
      return { ...body, actions: body.actions.map(map) };
    case "repeat":
    case "child":
      return { ...body, action: map(body.action) };
    default:
      return body;
  }
}
/** A copy with every object and block an action uses replaced by what the mappers return. */
export function mapObjects(
  spec: ActionSpec,
  object: (pointer: number) => number,
  block: (pointer: number) => number,
): ActionSpec {
  const inner = (action: ActionSpec) => mapObjects(action, object, block);
  const { body } = spec;
  switch (body.kind) {
    case "textures":
      return { ...spec, body: { ...body, textures: body.textures.map(object) } };
    case "texture":
      return { ...spec, body: { ...body, texture: object(body.texture) } };
    case "perform":
      return { ...spec, body: { ...body, target: object(body.target) } };
    case "child":
      return {
        ...spec,
        body: { ...body, action: inner(body.action), source: object(body.source) },
      };
    case "custom":
    case "block":
      return { ...spec, body: { ...body, block: block(body.block) } };
    default:
      return { ...spec, body: mapInner(body, inner) };
  }
}
export function sequenceDuration(actions: readonly ActionSpec[]): number {
  return actions.reduce((sum, action) => sum + action.duration, 0);
}
export function groupDuration(actions: readonly ActionSpec[]): number {
  return actions.reduce((longest, action) => Math.max(longest, action.duration), 0);
}

const IDLE: ActionBody = { kind: "idle", range: 0 };
const absolute = ({ mode }: Change) => mode === "to" || mode === "shortest";
function reversedChange(change: Change): Change {
  const { name, amount, mode, back } = change;
  if (back !== undefined) return { name, mode, amount: back, back: amount };
  return { name, mode, amount: mode === "times" ? 1 / amount : -amount };
}
function reversedBody(body: ActionBody): ActionBody {
  switch (body.kind) {
    case "change":
      return body.changes.some((change) => absolute(change) && change.back === undefined)
        ? IDLE
        : { kind: "change", changes: body.changes.map(reversedChange) };
    case "colorize":
    case "texture":
      return IDLE;
    case "path":
      return { ...body, backwards: !body.backwards };
    case "textures":
      return { ...body, textures: body.textures.toReversed() };
    case "sequence":
      return { kind: "sequence", actions: body.actions.map(reversedSpec).toReversed() };
    case "group":
    case "repeat":
    case "child":
      return mapInner(body, reversedSpec);
    default:
      return body;
  }
}
/** The action's documented reverse; an absolute change reverses to doing nothing as long. */
export function reversedSpec(spec: ActionSpec): ActionSpec {
  return { ...spec, body: reversedBody(spec.body) };
}
