import { floatBits, WORD_BYTES } from "../../abi/scalars";
import type { InstallMethods } from "../../frameworks/deferred";
import { GuestRaise } from "../../objc/guest-raise";
import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { installInstanceValues } from "../../objc/instance-values";
import { structureMethod } from "../../uikit/host";
import { INVALID } from "../../media/time/rational";
import type { Time } from "../../media/time/rational";
import { PixelCode } from "../frames/pixels";
import type { AvHost } from "../host";
import { RECT_WORDS, timeArgument } from "../reading/guest-values";
import { INVALID_ARGUMENT } from "../reading/instances";
import { installEmptyAreas } from "./empty-areas";
import { ticks } from "../timeline/timeline";
import { writeTime } from "../time";

const Output = {
  Any: "AVCaptureOutput",
  Video: "AVCaptureVideoDataOutput",
  Audio: "AVCaptureAudioDataOutput",
  Still: "AVCaptureStillImageOutput",
  File: "AVCaptureFileOutput",
  Movie: "AVCaptureMovieFileOutput",
  Metadata: "AVCaptureMetadataOutput",
} as const;
const Codec = { H264: "avc1", Jpeg: "jpeg" } as const;
const PIXEL_FORMATS = [PixelCode.Video, PixelCode.Full, PixelCode.Bgra];
/** Seconds between the fragments of a movie that is being recorded. */
const FRAGMENT_SECONDS = 10;
const LONG_BITS = 32n;
const NOTHING = 0n;
const WHOLE_PICTURE = [0, 0, 1, 1].map(floatBits);

const raise = (method: string, reason: string): never => {
  throw new GuestRaise(INVALID_ARGUMENT, `*** ${method} ${reason}`);
};
const longArgument = (args: (index: number) => number): bigint =>
  BigInt(args(Argument.First) >>> 0) | (BigInt(args(Argument.Second)) << LONG_BITS);

class Outputs {
  constructor(readonly host: AvHost) {}

  method(name: string, selector: string, implementation: HostMethod): void {
    this.host.method(name, false, selector, implementation);
  }
  /** A CMTime that an app may set, by the class and name of the property. */
  time(name: string, property: string, usual: Time): Map<number, Time> {
    const times = new Map<number, Time>(),
      setter = `set${property.slice(0, 1).toUpperCase()}${property.slice(1)}:`;
    this.host.structure(
      name,
      false,
      property,
      structureMethod((self, _args, destination) =>
        writeTime(this.host, destination, times.get(self) ?? usual),
      ),
    );
    this.method(name, setter, (self, args) => void times.set(self, timeArgument(args, 0)));
    return times;
  }
  /** A weak delegate that is told of something on a queue. */
  delegate(name: string, property: string, queueName: string, selector: string) {
    const delegates = new Map<number, { delegate: number; queue: number }>();
    const set = async (self: number, delegate: number, queue: number) => {
      const old = delegates.get(self);
      if (queue) this.host.retainQueue(queue);
      if (delegate) delegates.set(self, { delegate, queue });
      else delegates.delete(self);
      if (old?.queue) await this.host.releaseQueue(old.queue);
    };
    this.method(name, property, (self) => delegates.get(self)?.delegate ?? 0);
    this.method(name, queueName, (self) => delegates.get(self)?.queue ?? 0);
    this.method(name, selector, (self, args) => {
      const [delegate, queue] = [args(Argument.First), args(Argument.Second)];
      if (delegate && !queue) raise(`-[${name} ${selector}]`, "NULL queue passed");
      return set(self, delegate, delegate ? queue : 0);
    });
    return (self: number) => set(self, 0, 0);
  }
  numbers = (values: readonly number[]) =>
    this.host.array(values.map((value) => this.host.media().host.foundation.number(value)));
  names = (values: readonly string[]) =>
    this.host.array(values.map((value) => this.host.constant(value)));
}

function installDataOutputs(outputs: Outputs): void {
  const { host } = outputs;
  const samples = (name: string) =>
    outputs.delegate(
      name,
      "sampleBufferDelegate",
      "sampleBufferCallbackQueue",
      "setSampleBufferDelegate:queue:",
    );
  const shortest = outputs.time(Output.Video, "minFrameDuration", INVALID),
    video = samples(Output.Video),
    audio = samples(Output.Audio);
  installInstanceValues(
    host,
    Output.Video,
    { objects: ["videoSettings"], words: { alwaysDiscardsLateVideoFrames: 1 } },
    async (self) => {
      shortest.delete(self);
      await video(self);
      host.destroy(self);
    },
  );
  outputs.method(Output.Video, "availableVideoCVPixelFormatTypes", () =>
    outputs.numbers(PIXEL_FORMATS),
  );
  outputs.method(Output.Video, "availableVideoCodecTypes", () =>
    outputs.names([Codec.H264, Codec.Jpeg]),
  );
  // Both need to know what is captured.
  for (const [name, type] of [
    [Output.Video, "Video"],
    [Output.Audio, "Audio"],
  ] as const)
    outputs.method(name, `recommended${type}SettingsForAssetWriterWithOutputFileType:`, () => 0);
  outputs.method(Output.Audio, "dealloc", async (self) => {
    await audio(self);
    host.destroy(self);
  });
}

function installStillOutput(outputs: Outputs): void {
  const { host } = outputs,
    capture = "captureStillImageAsynchronouslyFromConnection:completionHandler:",
    jpeg = "jpegStillImageNSDataRepresentation:";
  installInstanceValues(host, Output.Still, {
    objects: ["outputSettings"],
    words: { automaticallyEnablesStillImageStabilizationWhenAvailable: 0 },
  });
  outputs.method(Output.Still, "availableImageDataCVPixelFormatTypes", () =>
    outputs.numbers(PIXEL_FORMATS),
  );
  outputs.method(Output.Still, "availableImageDataCodecTypes", () => outputs.names([Codec.Jpeg]));
  for (const name of [
    "isCapturingStillImage",
    "isStillImageStabilizationSupported",
    "isStillImageStabilizationActive",
  ])
    outputs.method(Output.Still, name, () => 0);
  outputs.method(Output.Still, capture, () =>
    raise(`-[${Output.Still} ${capture}]`, "- inactive/invalid connection passed."),
  );
  host.method(Output.Still, true, jpeg, () =>
    raise(`+[${Output.Still} ${jpeg}]`, "Not a jpeg sample buffer."),
  );
}

function installFileOutputs(outputs: Outputs): void {
  const { host } = outputs,
    start = "startRecordingToOutputFileURL:recordingDelegate:",
    longest = outputs.time(Output.File, "maxRecordedDuration", INVALID),
    fragments = outputs.time(Output.Movie, "movieFragmentInterval", ticks(FRAGMENT_SECONDS, 1));
  host.structure(
    Output.File,
    false,
    "recordedDuration",
    structureMethod((_self, _args, destination) => writeTime(host, destination, ticks(0, 1))),
  );
  for (const name of ["isRecording", "outputFileURL"]) outputs.method(Output.File, name, () => 0);
  outputs.method(Output.File, "recordedFileSize", () => NOTHING);
  outputs.method(Output.File, "stopRecording", () => undefined);
  const sizes = ["maxRecordedFileSize", "minFreeDiskSpaceLimit"].map((name) => {
    const values = new Map<number, bigint>();
    outputs.method(Output.File, name, (self) => values.get(self) ?? NOTHING);
    outputs.method(
      Output.File,
      `set${name.slice(0, 1).toUpperCase()}${name.slice(1)}:`,
      (self, args) => void values.set(self, longArgument(args)),
    );
    return values;
  });
  outputs.method(Output.File, start, () =>
    raise(`-[${Output.Movie} ${start}]`, "- no active/enabled connections."),
  );
  outputs.method(Output.File, "dealloc", (self) => {
    for (const values of [longest, ...sizes]) values.delete(self);
    host.destroy(self);
  });
  installInstanceValues(host, Output.Movie, { objects: ["metadata"] }, (self) => {
    fragments.delete(self);
    return host.deallocAs(Output.File, self);
  });
}

function installMetadataOutput(outputs: Outputs): void {
  const { host } = outputs,
    set = "setMetadataObjectTypes:",
    areas = new Map<number, readonly number[]>();
  const forget = outputs.delegate(
    Output.Metadata,
    "metadataObjectsDelegate",
    "metadataObjectsCallbackQueue",
    "setMetadataObjectsDelegate:queue:",
  );
  // The types depend on the camera.
  for (const name of ["availableMetadataObjectTypes", "metadataObjectTypes"])
    outputs.method(Output.Metadata, name, () => host.array([]));
  outputs.method(Output.Metadata, set, (_self, args) => {
    const types = args(Argument.First);
    if (types && host.media().host.items(types).length)
      raise(
        `-[${Output.Metadata} ${set}]`,
        "Unsupported type found - use -availableMetadataObjectTypes",
      );
  });
  host.structure(
    Output.Metadata,
    false,
    "rectOfInterest",
    structureMethod((self, _args, destination) =>
      (areas.get(self) ?? WHOLE_PICTURE).forEach((word, index) =>
        host.write(destination + index * WORD_BYTES, word),
      ),
    ),
  );
  outputs.method(
    Output.Metadata,
    "setRectOfInterest:",
    (self, args) =>
      void areas.set(
        self,
        Array.from({ length: RECT_WORDS }, (_, index) => args(index)),
      ),
  );
  outputs.method(Output.Metadata, "dealloc", async (self) => {
    areas.delete(self);
    await forget(self);
    host.destroy(self);
  });
}

/** Registers the outputs of a capture session, to which no device ever connects. */
export const installCaptureOutputs =
  (platform: AvHost): InstallMethods =>
  (sink) => {
    const host = { ...platform, ...sink },
      outputs = new Outputs(host);
    outputs.method(Output.Any, "connections", () => host.array([]));
    for (const name of [
      "connectionWithMediaType:",
      "transformedMetadataObjectForMetadataObject:connection:",
    ])
      outputs.method(Output.Any, name, () => 0);
    installEmptyAreas(host, Output.Any, [
      ["metadataOutputRectOfInterestForRect:", RECT_WORDS],
      ["rectForMetadataOutputRectOfInterest:", RECT_WORDS],
    ]);
    installDataOutputs(outputs);
    installStillOutput(outputs);
    installFileOutputs(outputs);
    installMetadataOutput(outputs);
  };
