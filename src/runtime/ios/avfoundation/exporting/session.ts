import { assetTags } from "../metadata/asset-metadata";
import { isPersonal } from "../metadata/tags";
import type { Tag } from "../metadata/tags";
import { AudioFileError } from "../../../audio/files/types";
import { floatBits } from "../../abi/scalars";
import { i64 } from "../../libc/float-words";
import { Argument } from "../../objc/host";
import type { GuestArguments, HostMethod } from "../../objc/host";
import { GuestRaise } from "../../objc/guest-raise";
import { structureMethod } from "../../uikit/host";
import { AvError, AV_ERROR_DOMAIN } from "../constants";
import { MediaFailure } from "../element";
import type { ReadingContext } from "../reading/context";
import { spanArgument } from "../reading/guest-values";
import {
  Instances,
  INTERNAL_INCONSISTENCY,
  INVALID_ARGUMENT,
  releaseAll,
  replace,
} from "../reading/instances";
import { INVALID_TIME, writeTime, writeTimeRange } from "../time";
import { WHOLE } from "../timeline/timeline";
import { FILE_KINDS } from "../writing/file-types";
import { compatiblePresets, expectedBytes } from "./compatibility";
import { exportMovie } from "./export-movie";
import { exportSource } from "./export-source";
import type { ExportRequest } from "./export-source";
import { presetFileTypes, PRESETS } from "./presets";

const SESSION = "AVAssetExportSession";
/** AVAssetExportSessionStatus. */
const Status = {
  Unknown: 0,
  Waiting: 1,
  Exporting: 2,
  Completed: 3,
  Failed: 4,
  Cancelled: 5,
} as const;

/** Retained objects that an app sets, by the name of their property. */
const OBJECTS = ["outputURL", "metadata", "metadataItemFilter", "audioTimePitchAlgorithm"] as const;
interface SessionState extends Omit<ExportRequest, "span" | "mix" | "composition" | "limit"> {
  span: ExportRequest["span"];
  /** A retained AVAudioMix and AVVideoComposition, or zero. */
  mix: number;
  composition: number;
  limit: number;
  readonly objects: Map<string, number>;
  fileType: string | undefined;
  streamed: boolean;
  status: number;
  progress: number;
  error: number;
}
type Sessions = Instances<SessionState>;
class Cancelled extends Error {}

function installCreation(context: ReadingContext, sessions: Sessions): void {
  const { host, registry } = context;
  const create = async (self: number, args: GuestArguments): Promise<number> => {
    const [asset, name] = [args(Argument.First), args(Argument.Second)],
      preset = name ? host.text(name) : "";
    if (!registry.assets.has(asset) || !PRESETS.includes(preset)) {
      await host.release(self);
      return 0;
    }
    return sessions.add(self, {
      asset: host.retain(asset),
      preset,
      span: WHOLE,
      mix: 0,
      composition: 0,
      limit: 0,
      objects: new Map(),
      fileType: undefined,
      streamed: false,
      status: Status.Unknown,
      progress: 0,
      error: 0,
    });
  };
  host.method(SESSION, false, "initWithAsset:presetName:", create);
  host.method(SESSION, true, "exportSessionWithAsset:presetName:", async (_, args) => {
    const made = await create(host.alloc(host.classNamed(SESSION)), args);
    return made && host.autorelease(made);
  });
  const names = (list: readonly string[]) => host.array(list.map((name) => host.constant(name)));
  host.method(SESSION, true, "allExportPresets", () => names(PRESETS));
  host.method(SESSION, true, "exportPresetsCompatibleWithAsset:", async (_, args) =>
    names(await compatiblePresets(context, args(Argument.First))),
  );
  host.method(
    SESSION,
    true,
    "determineCompatibilityOfExportPreset:withAsset:outputFileType:completionHandler:",
    async (_, args) => {
      const [name, asset, type, handler] = [
          args(Argument.First),
          args(Argument.Second),
          args(Argument.Third),
          args(Argument.Fourth),
        ],
        preset = name ? host.text(name) : "",
        presets = await compatiblePresets(context, asset, true),
        fits =
          presets.includes(preset) && (!type || presetFileTypes(preset).includes(host.text(type)));
      if (handler) await host.background(handler, [Number(fits)]);
    },
  );
  host.method(SESSION, false, "supportedFileTypes", (self) =>
    names(presetFileTypes(sessions.get(self).preset)),
  );
  host.method(
    SESSION,
    false,
    "determineCompatibleFileTypesWithCompletionHandler:",
    async (self, args) => {
      const handler = args(Argument.First),
        types = names(presetFileTypes(sessions.get(self).preset));
      if (!handler) return;
      host.retain(types);
      await host.background(handler, [types], () => host.release(types));
    },
  );
}

function installProperties(context: ReadingContext, sessions: Sessions): void {
  const { host } = context;
  const method = (selector: string, implementation: HostMethod) =>
    host.method(SESSION, false, selector, implementation);
  const setterOf = (name: string) => `set${name.slice(0, 1).toUpperCase()}${name.slice(1)}:`;
  for (const name of OBJECTS) {
    method(name, (self) => sessions.get(self).objects.get(name) ?? 0);
    method(setterOf(name), (self, args) => {
      const { objects } = sessions.get(self);
      return replace(host, objects.get(name) ?? 0, args(0), (kept) => objects.set(name, kept));
    });
  }
  for (const [name, key] of [
    ["audioMix", "mix"],
    ["videoComposition", "composition"],
  ] as const) {
    method(name, (self) => sessions.get(self)[key]);
    method(setterOf(name), (self, args) => {
      const state = sessions.get(self);
      return replace(host, state[key], args(0), (kept) => (state[key] = kept));
    });
  }
  method("asset", (self) => sessions.get(self).asset);
  method("presetName", (self) => host.constant(sessions.get(self).preset));
  method("customVideoCompositor", () => 0);
  method("outputFileType", (self) => {
    const { fileType } = sessions.get(self);
    return fileType ? host.constant(fileType) : 0;
  });
  method("setOutputFileType:", (self, args) => {
    const state = sessions.get(self),
      type = args(0) ? host.text(args(0)) : undefined;
    if (type && !presetFileTypes(state.preset).includes(type))
      throw new GuestRaise(INVALID_ARGUMENT, "Invalid output file type");
    state.fileType = type;
  });
  method("shouldOptimizeForNetworkUse", (self) => Number(sessions.get(self).streamed));
  method("setShouldOptimizeForNetworkUse:", (self, args) => {
    sessions.get(self).streamed = !!args(0);
  });
  method("fileLengthLimit", (self) => BigInt(sessions.get(self).limit));
  method("setFileLengthLimit:", (self, args) => {
    sessions.get(self).limit = Math.max(0, Number(i64(args, 0)));
  });
  method("setTimeRange:", (self, args) => {
    sessions.get(self).span = spanArgument(args, 0);
  });
  host.structure(
    SESSION,
    false,
    "timeRange",
    structureMethod((self, _args, destination) => {
      const { start, duration } = sessions.get(self).span;
      writeTimeRange(host, destination, start, duration);
    }),
  );
  method("status", (self) => sessions.get(self).status);
  method("error", (self) => sessions.get(self).error);
  method("progress", (self) => floatBits(sessions.get(self).progress));
}
/** What an export would come to, which needs a look at the media. */
function installEstimates(context: ReadingContext, sessions: Sessions): void {
  const { host } = context,
    source = (self: number) => exportSource(context, sessions.get(self)).catch(() => undefined);
  host.structure(
    SESSION,
    false,
    "maxDuration",
    structureMethod(async (self, _args, destination) => {
      const found = await source(self);
      writeTime(host, destination, found ? found.span.duration : INVALID_TIME);
    }),
  );
  host.method(SESSION, false, "estimatedOutputFileLength", async (self) => {
    const found = await source(self),
      { preset, limit } = sessions.get(self),
      bytes = found ? expectedBytes(preset, found) : 0;
    return BigInt(limit ? Math.min(limit, bytes) : bytes);
  });
}

const codeOf = (error: unknown): number =>
  error instanceof MediaFailure
    ? error.code
    : error instanceof AudioFileError
      ? AvError.ExportFailed
      : AvError.Unknown;

/** The metadata that the app set, or else what the file of the asset has. */
async function sessionTags(
  { metadata, registry }: ReadingContext,
  { asset, objects }: SessionState,
): Promise<readonly Tag[]> {
  const list = objects.get("metadata") ?? 0,
    tags = list ? metadata.tags(list) : await assetTags(registry, asset);
  if (!objects.get("metadataItemFilter")) return tags;
  return tags.filter(({ keySpace, key }) => !isPersonal(keySpace, key));
}

function installExport(context: ReadingContext, sessions: Sessions): void {
  const { host } = context;
  /** Makes the file and stores it, unless the app cancels the session first. */
  const run = async (state: SessionState, url: number, type: string): Promise<void> => {
    const kind = FILE_KINDS.get(type),
      progress = (share: number) => {
        if (state.status === Status.Cancelled) throw new Cancelled();
        state.progress = Math.max(state.progress, Math.min(1, share));
      };
    if (!kind) throw new MediaFailure(AvError.Unknown, "The file type cannot be written");
    if (await host.files.exists(url))
      throw new MediaFailure(AvError.FileAlreadyExists, "There is a file at the URL");
    progress(0);
    state.status = Status.Exporting;
    const request = { ...state, tags: await sessionTags(context, state) },
      file = await exportMovie(context, request, kind, { streamed: state.streamed, progress });
    progress(1);
    await host.files.write(url, file);
    state.status = Status.Completed;
  };
  host.method(SESSION, false, "exportAsynchronouslyWithCompletionHandler:", async (self, args) => {
    const handler = args(Argument.First),
      state = sessions.get(self),
      url = state.objects.get("outputURL") ?? 0,
      { fileType } = state,
      refuse = (name: string, reason: string) => {
        throw new GuestRaise(
          name,
          `*** -[${SESSION} exportAsynchronouslyWithCompletionHandler:] ${reason}`,
        );
      };
    if (state.status !== Status.Unknown)
      refuse(INTERNAL_INCONSISTENCY, "The session has already exported");
    if (!url) refuse(INVALID_ARGUMENT, "Invalid output URL");
    if (!fileType) return refuse(INVALID_ARGUMENT, "Invalid output file type");
    const block = handler ? await host.copyBlock(handler) : 0;
    state.status = Status.Waiting;
    host.retain(self);
    host.retain(url);
    host.later(async () => {
      void run(state, url, fileType)
        .catch((error: unknown) => {
          if (error instanceof Cancelled || state.status === Status.Cancelled) return;
          host.note("AVAssetExportSession stopped", String(error));
          state.status = Status.Failed;
          state.error = host.retain(host.error(codeOf(error), AV_ERROR_DOMAIN));
        })
        .then(() =>
          host.later(async () => {
            if (block) {
              await host.background(block, []);
              await host.releaseBlock(block);
            }
            await releaseAll(host, [url, self]);
          }),
        );
    });
  });
  host.method(SESSION, false, "cancelExport", (self) => {
    const state = sessions.get(self);
    if (state.status === Status.Waiting || state.status === Status.Exporting)
      state.status = Status.Cancelled;
  });
}

/** AVAssetExportSession: a new file from an asset. */
export function installExportSessions(context: ReadingContext): void {
  const { host } = context,
    sessions: Sessions = new Instances(SESSION);
  installCreation(context, sessions);
  installProperties(context, sessions);
  installEstimates(context, sessions);
  installExport(context, sessions);
  host.method(SESSION, false, "dealloc", async (self) => {
    const state = sessions.take(self);
    if (state) {
      const { asset, mix, composition, error, objects } = state;
      await releaseAll(host, [asset, mix, composition, error, ...objects.values()]);
    }
    host.destroy(self);
  });
}
