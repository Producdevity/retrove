import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { floatBits, floatFromBits } from "../../abi/scalars";
import { structureMethod } from "../../uikit/host";
import { isNumeric } from "../../media/time/arithmetic";
import { pointerResult } from "../../objc/runtime-types";
import { loaded, trackObjects } from "../asset";
import { MediaType } from "../constants";
import { boundsOf } from "../frames/geometry";
import type { ReadingContext } from "../reading/context";
import { floatArguments, NOTHING, spanArgument, timeArgument } from "../reading/guest-values";
import { SPAN_WORDS } from "../reading/guest-values";
import { releaseAll, replace } from "../reading/instances";
import { secondsTime, writeSize, writeTime } from "../time";
import { ticks } from "../timeline/timeline";
import type { Span } from "../timeline/timeline";
import { installInstructions } from "./instructions";
import type { VideoCompositions } from "./plans";
import { problems } from "./validation";

const Composition = "AVVideoComposition";
const MutableComposition = "AVMutableVideoComposition";
const Tool = "AVVideoCompositionCoreAnimationTool";
const DEFAULT_FRAME_RATE = 30;

/** The span of a whole asset. */
async function wholeSpan({ registry }: ReadingContext, asset: number): Promise<Span> {
  const state = registry.assets.get(asset),
    info = state && (await loaded(state));
  return info
    ? { start: ticks(0, 1), duration: { ...secondsTime(info.duration), epoch: 0n } }
    : NOTHING;
}

/** Fills a composition so that it shows the video of an asset the way it is meant to be seen. */
async function describeAsset(
  context: ReadingContext,
  compositions: VideoCompositions,
  self: number,
  asset: number,
): Promise<number> {
  const { host, registry } = context,
    state = compositions.states.get(compositions.create(self)),
    tracks = (await trackObjects(host, registry, asset)).flatMap((pointer) => {
      const info = registry.tracks.get(pointer)?.info;
      return info?.mediaType === MediaType.Video ? [info] : [];
    }),
    span = await wholeSpan(context, asset),
    rate = Math.max(0, ...tracks.map(({ frameRate }) => frameRate)) || DEFAULT_FRAME_RATE;
  state.frame = ticks(1, Math.round(rate));
  const [first] = tracks;
  if (!first) return self;
  const shown = boundsOf(first, first.transform);
  state.size = { width: shown.width, height: shown.height };
  const make = (name: string) => host.alloc(host.classNamed(name)),
    instruction = compositions.createInstruction(make("AVMutableVideoCompositionInstruction")),
    made = compositions.instructions.get(instruction);
  made.span = span;
  made.layers = tracks.map(({ id, width, height, transform }) => {
    const layer = compositions.createLayer(make("AVMutableVideoCompositionLayerInstruction"), id),
      { a, b, c, d, tx, ty } = transform,
      { x, y } = boundsOf({ width, height }, transform),
      values = [a, b, c, d, tx - x, ty - y];
    compositions.layers.get(layer).transform.push({ span: NOTHING, from: values, to: values });
    return layer;
  });
  state.instructions = [instruction];
  return self;
}

function installCreation(context: ReadingContext, compositions: VideoCompositions): void {
  const { host } = context;
  host.method(Composition, false, "init", (self) => compositions.create(self));
  host.method(MutableComposition, true, "videoComposition", () =>
    host.autorelease(compositions.create(host.alloc(host.classNamed(MutableComposition)))),
  );
  for (const name of [Composition, MutableComposition])
    host.method(name, true, "videoCompositionWithPropertiesOfAsset:", async (_, args) =>
      host.autorelease(
        await describeAsset(
          context,
          compositions,
          host.alloc(host.classNamed(name)),
          args(Argument.First),
        ),
      ),
    );
  for (const [selectors, name] of [
    [["copy", "copyWithZone:"], Composition],
    [["mutableCopy", "mutableCopyWithZone:"], MutableComposition],
  ] as const)
    for (const selector of selectors)
      host.method(Composition, false, selector, (self) =>
        compositions.copy(self, host.alloc(host.classNamed(name))),
      );
  host.method(Composition, false, "dealloc", async (self) => {
    await compositions.drop(self);
    host.destroy(self);
  });
}

function installValues({ host, maker }: ReadingContext, { states }: VideoCompositions): void {
  const method = (selector: string, implementation: HostMethod) =>
    host.method(Composition, false, selector, implementation);
  const change = (selector: string, implementation: HostMethod) =>
    host.method(MutableComposition, false, selector, implementation);
  host.structure(
    Composition,
    false,
    "frameDuration",
    structureMethod((self, _args, destination) =>
      writeTime(host, destination, states.get(self).frame),
    ),
  );
  change("setFrameDuration:", (self, args) => {
    states.get(self).frame = timeArgument(args, 0);
  });
  host.structure(
    Composition,
    false,
    "renderSize",
    structureMethod((self, _args, destination) => {
      const { width, height } = states.get(self).size;
      writeSize(host, destination, width, height);
    }),
  );
  change("setRenderSize:", (self, args) => {
    const [width = 0, height = 0] = floatArguments(args, 0, Argument.Third);
    states.get(self).size = { width, height };
  });
  method("renderScale", (self) => floatBits(states.get(self).scale));
  change("setRenderScale:", (self, args) => {
    states.get(self).scale = floatFromBits(args(Argument.First));
  });
  method("instructions", (self) => host.array(states.get(self).instructions));
  change("setInstructions:", async (self, args) => {
    const state = states.get(self),
      previous = state.instructions,
      list = args(Argument.First);
    state.instructions = (list ? maker.media.host.items(list) : []).map((entry) =>
      host.retain(entry),
    );
    await releaseAll(host, previous);
  });
  method("animationTool", (self) => states.get(self).tool);
  change("setAnimationTool:", (self, args) => {
    const state = states.get(self);
    return replace(host, state.tool, args(Argument.First), (kept) => (state.tool = kept));
  });
  method("customVideoCompositorClass", (self) => states.get(self).compositor);
  change("setCustomVideoCompositorClass:", (self, args) => {
    states.get(self).compositor = args(Argument.First);
  });
}

function installValidation(context: ReadingContext, compositions: VideoCompositions): void {
  const { host, registry } = context,
    { states, instructions, layers } = compositions;
  host.method(
    Composition,
    false,
    "isValidForAsset:timeRange:validationDelegate:",
    async (self, args) => {
      const asset = args(Argument.First),
        given = spanArgument(args, 1),
        delegate = args(1 + SPAN_WORDS),
        whole = await wholeSpan(context, asset),
        tracks = asset ? await trackObjects(host, registry, asset) : [],
        state = states.get(self),
        found = problems({
          state,
          instructions: state.instructions.map((pointer) => ({
            pointer,
            state: instructions.find(pointer),
          })),
          layer: (pointer) => layers.find(pointer),
          span: isNumeric(given.duration) ? given : whole,
          asset,
          tracks: new Set(tracks.flatMap((track) => registry.tracks.get(track)?.info.id ?? [])),
          key: (name) => host.string(name),
        });
      let valid = true;
      for (const { selector, args: details } of found) {
        valid = false;
        if (!delegate) break;
        const goesOn = await host.send(delegate, selector, [self, ...details], true);
        if (!(pointerResult(goesOn) & 1)) break;
      }
      return Number(valid);
    },
  );
}

/** Animation tools are kept, but only an export would use one. */
function installTool({ host }: ReadingContext): void {
  for (const selector of [
    "videoCompositionCoreAnimationToolWithAdditionalLayer:asTrackID:",
    "videoCompositionCoreAnimationToolWithPostProcessingAsVideoLayer:inLayer:",
    "videoCompositionCoreAnimationToolWithPostProcessingAsVideoLayers:inLayer:",
  ])
    host.method(Tool, true, selector, () => host.autorelease(host.alloc(host.classNamed(Tool))));
}

/** AVVideoComposition: how the pictures of tracks are put together into one. */
export function installVideoCompositions(context: ReadingContext): void {
  const { compositions } = context;
  installCreation(context, compositions);
  installValues(context, compositions);
  installValidation(context, compositions);
  installInstructions(context, compositions);
  installTool(context);
}
