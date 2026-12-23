import { floatBits } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { structureMethod } from "../../uikit/host";
import type { ReadingContext } from "../reading/context";
import {
  floatArguments,
  NOTHING,
  RECT_WORDS,
  spanArgument,
  storeSpan,
  storeWords,
  timeArgument,
  TRANSFORM_WORDS,
} from "../reading/guest-values";
import { releaseAll, replace } from "../reading/instances";
import { TIME_WORDS, writeTimeRange } from "../time";
import type { LayerState, VideoCompositions } from "./plans";
import { changes, rampAt } from "./ramps";

const LayerInstruction = "AVVideoCompositionLayerInstruction";
const MutableLayerInstruction = "AVMutableVideoCompositionLayerInstruction";
const Instruction = "AVVideoCompositionInstruction";
const MutableInstruction = "AVMutableVideoCompositionInstruction";

const RAMPS = [
  { name: "Opacity", field: "opacity", words: 1 },
  { name: "Transform", field: "transform", words: TRANSFORM_WORDS },
  { name: "CropRectangle", field: "crop", words: RECT_WORDS },
] as const satisfies readonly { name: string; field: keyof LayerState; words: number }[];

function installLayerInstructions(
  { host, registry }: ReadingContext,
  compositions: VideoCompositions,
): void {
  const { layers } = compositions;
  const create = (track: number) =>
    host.autorelease(
      compositions.createLayer(host.alloc(host.classNamed(MutableLayerInstruction)), track),
    );
  host.method(LayerInstruction, false, "init", (self) => compositions.createLayer(self, 0));
  host.method(MutableLayerInstruction, true, "videoCompositionLayerInstruction", () => create(0));
  host.method(
    MutableLayerInstruction,
    true,
    "videoCompositionLayerInstructionWithAssetTrack:",
    (_, args) => create(registry.tracks.get(args(Argument.First))?.info.id ?? 0),
  );
  host.method(LayerInstruction, false, "trackID", (self) => layers.get(self).track);
  host.method(MutableLayerInstruction, false, "setTrackID:", (self, args) => {
    layers.get(self).track = args(Argument.First);
  });
  for (const { name, field, words } of RAMPS) {
    host.method(MutableLayerInstruction, false, `set${name}:atTime:`, (self, args) => {
      const values = floatArguments(args, 0, words),
        span = { ...NOTHING, start: timeArgument(args, words) };
      layers.get(self)[field].push({ span, from: values, to: values });
    });
    host.method(
      MutableLayerInstruction,
      false,
      `set${name}RampFromStart${name}:toEnd${name}:timeRange:`,
      (self, args) => {
        const from = floatArguments(args, 0, words),
          to = floatArguments(args, words, words);
        layers.get(self)[field].push({ span: spanArgument(args, words + words), from, to });
      },
    );
    host.method(
      LayerInstruction,
      false,
      `get${name}RampForTime:start${name}:end${name}:timeRange:`,
      (self, args) => {
        const ramp = rampAt(layers.get(self)[field], timeArgument(args, 0));
        if (!ramp) return 0;
        storeWords(host, args(TIME_WORDS), ramp.from.map(floatBits));
        storeWords(host, args(TIME_WORDS + 1), ramp.to.map(floatBits));
        storeSpan(host, args(TIME_WORDS + Argument.Third), ramp.span);
        return 1;
      },
    );
  }
  for (const selector of ["copy", "copyWithZone:", "mutableCopy", "mutableCopyWithZone:"])
    host.method(LayerInstruction, false, selector, (self) =>
      compositions.copyLayer(self, host.alloc(host.classNamed(MutableLayerInstruction))),
    );
  host.method(LayerInstruction, false, "dealloc", (self) => {
    layers.take(self);
    host.destroy(self);
  });
}
function installInstructionValues(
  { host, maker }: ReadingContext,
  { instructions, layers }: VideoCompositions,
): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(Instruction, false, selector, implementation);
  const change = (selector: string, implementation: HostMethod) =>
    host.method(MutableInstruction, false, selector, implementation);
  const layersOf = (self: number) =>
    instructions.get(self).layers.flatMap((layer) => layers.find(layer) ?? []);
  host.structure(
    Instruction,
    false,
    "timeRange",
    structureMethod((self, _args, destination) => {
      const { start, duration } = instructions.get(self).span;
      writeTimeRange(host, destination, start, duration);
    }),
  );
  change("setTimeRange:", (self, args) => {
    instructions.get(self).span = spanArgument(args, 0);
  });
  method("backgroundColor", (self) => instructions.get(self).background);
  change("setBackgroundColor:", (self, args) => {
    const state = instructions.get(self);
    return replace(host, state.background, args(0), (kept) => (state.background = kept));
  });
  method("layerInstructions", (self) => host.array(instructions.get(self).layers));
  change("setLayerInstructions:", async (self, args) => {
    const state = instructions.get(self),
      previous = state.layers,
      list = args(Argument.First);
    state.layers = (list ? maker.media.host.items(list) : []).map((layer) => host.retain(layer));
    await releaseAll(host, previous);
  });
  method("enablePostProcessing", (self) => Number(instructions.get(self).processed));
  change("setEnablePostProcessing:", (self, args) => {
    instructions.get(self).processed = !!args(Argument.First);
  });
  method("requiredSourceTrackIDs", (self) => {
    const ids = new Set(layersOf(self).map(({ track }) => track));
    return host.array([...ids].map((id) => maker.media.host.foundation.number(id)));
  });
  method("passthroughTrackID", () => 0);
  method("containsTweening", (self) =>
    Number(
      layersOf(self).some((layer) =>
        RAMPS.some(({ field }) => layer[field].some((ramp) => changes(ramp))),
      ),
    ),
  );
}

/** What the tracks of a video composition do, and when. */
export function installInstructions(
  context: ReadingContext,
  compositions: VideoCompositions,
): void {
  const { host } = context;
  installLayerInstructions(context, compositions);
  installInstructionValues(context, compositions);
  const make = () => host.alloc(host.classNamed(MutableInstruction));
  host.method(Instruction, false, "init", (self) => compositions.createInstruction(self));
  host.method(MutableInstruction, true, "videoCompositionInstruction", () =>
    host.autorelease(compositions.createInstruction(make())),
  );
  for (const selector of ["copy", "copyWithZone:", "mutableCopy", "mutableCopyWithZone:"])
    host.method(Instruction, false, selector, (self) => compositions.copyInstruction(self, make()));
  host.method(Instruction, false, "dealloc", async (self) => {
    await compositions.dropInstruction(self);
    host.destroy(self);
  });
}
