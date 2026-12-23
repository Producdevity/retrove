import { compare, isNumeric } from "../../media/time/arithmetic";
import type { Time } from "../../media/time/rational";
import type { AvHost } from "../host";
import type { Size } from "../frames/geometry";
import { Instances, releaseAll } from "../reading/instances";
import { NOTHING } from "../reading/guest-values";
import { endOf, ticks } from "../timeline/timeline";
import type { Span } from "../timeline/timeline";
import type { Ramp } from "./ramps";

/** What one track does while an instruction holds. */
export interface LayerState {
  track: number;
  readonly opacity: Ramp[];
  readonly transform: Ramp[];
  readonly crop: Ramp[];
}
export interface InstructionState {
  span: Span;
  /** A retained CGColor, or zero for black. */
  background: number;
  /** Retained layer instructions, the topmost first. */
  layers: number[];
  processed: boolean;
}
export interface CompositionState {
  frame: Time;
  size: Size;
  scale: number;
  /** Retained instructions in the order of time. */
  instructions: number[];
  /** A retained AVVideoCompositionCoreAnimationTool, or zero. */
  tool: number;
  /** The app's class of compositor, or zero. */
  compositor: number;
}
export interface InstructionPlan {
  readonly span: Span;
  readonly background: string;
  readonly layers: readonly Readonly<LayerState>[];
}
/** What a video composition says, as it was when it was put to use. */
export interface CompositionPlan {
  readonly frame: Time;
  readonly size: Size;
  readonly instructions: readonly InstructionPlan[];
}

const BLACK = "black";
const emptyLayer = (): LayerState => ({ track: 0, opacity: [], transform: [], crop: [] });

/** The AVVideoComposition objects of an app with their instructions. */
export class VideoCompositions {
  readonly layers = new Instances<LayerState>("AVVideoCompositionLayerInstruction");
  readonly instructions = new Instances<InstructionState>("AVVideoCompositionInstruction");
  readonly states = new Instances<CompositionState>("AVVideoComposition");
  constructor(private readonly host: Pick<AvHost, "retain" | "release" | "color">) {}

  createLayer(self: number, track: number): number {
    return this.layers.add(self, { ...emptyLayer(), track });
  }
  copyLayer(source: number, target: number): number {
    const { track, opacity, transform, crop } = this.layers.get(source);
    return this.layers.add(target, {
      track,
      opacity: [...opacity],
      transform: [...transform],
      crop: [...crop],
    });
  }
  createInstruction(self: number): number {
    return this.instructions.add(self, {
      span: NOTHING,
      background: 0,
      layers: [],
      processed: true,
    });
  }
  copyInstruction(source: number, target: number): number {
    const { background, layers, ...rest } = this.instructions.get(source);
    return this.instructions.add(target, {
      ...rest,
      background: background && this.host.retain(background),
      layers: layers.map((layer) => this.host.retain(layer)),
    });
  }
  async dropInstruction(self: number): Promise<void> {
    const state = this.instructions.take(self);
    if (state) await releaseAll(this.host, [state.background, ...state.layers]);
  }
  create(self: number): number {
    return this.states.add(self, {
      frame: ticks(0, 1),
      size: { width: 0, height: 0 },
      scale: 1,
      instructions: [],
      tool: 0,
      compositor: 0,
    });
  }
  copy(source: number, target: number): number {
    const { instructions, tool, ...rest } = this.states.get(source);
    return this.states.add(target, {
      ...rest,
      instructions: instructions.map((entry) => this.host.retain(entry)),
      tool: tool && this.host.retain(tool),
    });
  }
  async drop(self: number): Promise<void> {
    const state = this.states.take(self);
    if (state) await releaseAll(this.host, [state.tool, ...state.instructions]);
  }

  /** Undefined for a composition that nothing can be drawn with. */
  plan(composition: number): CompositionPlan | undefined {
    const state = this.states.find(composition);
    if (!state) return undefined;
    const { frame, size, instructions } = state;
    if (
      !isNumeric(frame) ||
      compare(frame, NOTHING.start) <= 0 ||
      !(size.width > 0 && size.height > 0)
    )
      return undefined;
    const plans = instructions.flatMap((pointer) => {
      const found = this.instructions.find(pointer);
      if (!found) return [];
      const layers = found.layers.flatMap((layer) => this.layers.find(layer) ?? []);
      return [
        {
          span: found.span,
          background: (found.background && this.host.color(found.background)) || BLACK,
          layers: layers.map(({ track, opacity, transform, crop }) => ({
            track,
            opacity: [...opacity],
            transform: [...transform],
            crop: [...crop],
          })),
        },
      ];
    });
    // An instruction of a class of the app's own is for a compositor of its own.
    if (!plans.length || plans.length !== instructions.length) return undefined;
    const joined = plans.every(({ span }, index) => {
      const next = plans[index + 1];
      return !next || compare(endOf(span), next.span.start) === 0;
    });
    return joined ? { frame, size, instructions: plans } : undefined;
  }
}
