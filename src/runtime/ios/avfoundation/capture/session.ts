import { ExceptionName, GuestRaise } from "../../foundation/exceptions";
import { Argument } from "../../objc/host";
import type { HostMethod } from "../../objc/host";
import { installInstanceValues } from "../../objc/instance-values";
import { replyLater } from "../../services/host";
import {
  AV_ERROR_DOMAIN,
  AvClass,
  AvError,
  Authorization,
  CapturePreset,
  DEFAULT_PRESET,
  Gravity,
} from "../constants";
import type { AvHost } from "../host";
import { installEmptyAreas, POINT_WORDS } from "./empty-areas";
import { RECT_WORDS } from "../reading/guest-values";

const PRESETS: readonly string[] = CapturePreset;
const GRAVITIES: readonly string[] = Object.values(Gravity);

const SESSION_FLAGS = {
  automaticallyConfiguresApplicationAudioSession: 1,
  usesApplicationAudioSession: 1,
} as const;
/** Of the preview: there is no connection and so nothing to mirror or turn. */
const PORTRAIT = 1;
const PREVIEW_VALUES = [
  "connection",
  "isMirroringSupported",
  "isOrientationSupported",
  "transformedMetadataObjectForMetadataObject:",
] as const;

/**
 * Capture on a machine with no camera or microphone to give an app. The authorization status is
 * Denied, matching the denied microphone permission AVAudioSession reports, so apps take their
 * no-access path rather than waiting for a prompt that cannot be answered.
 */
export function installCapture(host: AvHost): void {
  installDevices(host);
  installSession(host);
  installPreview(host);
}

function installDevices(host: AvHost): void {
  host.hostClass(AvClass.CaptureDevice, AvClass.Object);
  host.hostClass("AVCaptureInput", AvClass.Object);
  host.hostClass(AvClass.CaptureInput, "AVCaptureInput");
  const classMethod = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.CaptureDevice, true, selector, implementation);
  classMethod("devices", () => host.array([]));
  classMethod("devicesWithMediaType:", () => host.array([]));
  classMethod("defaultDeviceWithMediaType:", () => 0);
  classMethod("deviceWithUniqueID:", () => 0);
  classMethod("authorizationStatusForMediaType:", () => Authorization.Denied);
  classMethod("requestAccessForMediaType:completionHandler:", (_, args) =>
    replyLater(host, args(Argument.Second), () => [0]),
  );
  const unavailable = (error: number): number => {
    if (error) host.write(error, host.error(AvError.DeviceNotConnected, AV_ERROR_DOMAIN));
    return 0;
  };
  host.method(AvClass.CaptureInput, true, "deviceInputWithDevice:error:", (_, args) =>
    unavailable(args(Argument.Second)),
  );
  host.method(AvClass.CaptureInput, false, "initWithDevice:error:", (self, args) => {
    host.destroy(self);
    return unavailable(args(Argument.Second));
  });
}

function installSession(host: AvHost): void {
  host.hostClass(AvClass.CaptureSession, AvClass.Object);
  const presets = new Map<number, string>(),
    outputs = new Map<number, readonly number[]>();
  const accepts = async (self: number, output: number) =>
    !!output &&
    !outputs.get(self)?.includes(output) &&
    !!(await host.send(output, "isKindOfClass:", [host.classNamed("AVCaptureOutput")]));
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.CaptureSession, false, selector, implementation);
  for (const selector of ["canAddInput:", "isRunning", "isInterrupted", "masterClock"])
    method(selector, () => 0);
  method("addInput:", () => {
    throw new GuestRaise(
      ExceptionName.InvalidArgument,
      "Capture session has no device that can supply this input",
    );
  });
  method("canAddOutput:", async (self, args) => Number(await accepts(self, args(Argument.First))));
  method("addOutput:", async (self, args) => {
    const output = args(Argument.First);
    if (!(await accepts(self, output)))
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "*** -[AVCaptureSession addOutput:] The output cannot be added to this session",
      );
    outputs.set(self, [...(outputs.get(self) ?? []), host.retain(output)]);
  });
  method("removeOutput:", async (self, args) => {
    const output = args(Argument.First),
      held = outputs.get(self) ?? [];
    if (!held.includes(output)) return;
    outputs.set(
      self,
      held.filter((other) => other !== output),
    );
    await host.release(output);
  });
  for (const selector of [
    "removeInput:",
    "beginConfiguration",
    "commitConfiguration",
    "startRunning",
    "stopRunning",
  ])
    method(selector, () => undefined);
  method("inputs", () => host.array([]));
  method("outputs", (self) => host.array(outputs.get(self) ?? []));
  method("sessionPreset", (self) => host.constant(presets.get(self) ?? DEFAULT_PRESET));
  method("canSetSessionPreset:", (_, args) =>
    Number(PRESETS.includes(host.text(args(Argument.First)))),
  );
  method("setSessionPreset:", (self, args) => {
    const preset = host.text(args(Argument.First));
    if (!PRESETS.includes(preset))
      throw new GuestRaise(ExceptionName.InvalidArgument, `Unsupported session preset ${preset}`);
    presets.set(self, preset);
  });
  installInstanceValues(host, AvClass.CaptureSession, { words: SESSION_FLAGS }, async (self) => {
    presets.delete(self);
    const held = outputs.get(self) ?? [];
    outputs.delete(self);
    for (const output of held) await host.release(output);
    host.destroy(self);
  });
}

function installPreview(host: AvHost): void {
  host.hostClass(AvClass.CapturePreview, AvClass.CoreLayer);
  const sessions = new Map<number, number>();
  const gravities = new Map<number, string>();
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.CapturePreview, false, selector, implementation);
  const attach = async (self: number, session: number): Promise<void> => {
    const previous = sessions.get(self) ?? 0;
    sessions.set(self, session ? host.retain(session) : 0);
    if (previous) await host.release(previous);
  };
  host.method(AvClass.CapturePreview, true, "layerWithSession:", async (klass, args) => {
    const created = await host.send(host.alloc(klass), "init");
    if (typeof created !== "number") throw new Error("Preview layer initializer failed.");
    await attach(created, args(Argument.First));
    return host.autorelease(created);
  });
  method("initWithSession:", async (self, args) => {
    const created = await host.send(self, "init");
    if (typeof created !== "number") return 0;
    await attach(created, args(Argument.First));
    return created;
  });
  for (const name of PREVIEW_VALUES) method(name, () => 0);
  method("session", (self) => sessions.get(self) ?? 0);
  method("setSession:", (self, args) => attach(self, args(Argument.First)));
  method("videoGravity", (self) => host.constant(gravities.get(self) ?? Gravity.ResizeAspect));
  method("setVideoGravity:", (self, args) => {
    const gravity = host.text(args(Argument.First));
    if (!GRAVITIES.includes(gravity))
      throw new GuestRaise(ExceptionName.InvalidArgument, `Invalid video gravity ${gravity}`);
    gravities.set(self, gravity);
  });
  installEmptyAreas(host, AvClass.CapturePreview, [
    ["captureDevicePointOfInterestForPoint:", POINT_WORDS],
    ["pointForCaptureDevicePointOfInterest:", POINT_WORDS],
    ["metadataOutputRectOfInterestForRect:", RECT_WORDS],
    ["rectForMetadataOutputRectOfInterest:", RECT_WORDS],
  ]);
  const properties = {
    words: { orientation: PORTRAIT, automaticallyAdjustsMirroring: 1 },
    flags: { mirrored: 0 },
  };
  installInstanceValues(host, AvClass.CapturePreview, properties, async (self) => {
    const session = sessions.get(self) ?? 0;
    sessions.delete(self);
    gravities.delete(self);
    if (session) await host.release(session);
    await host.deallocAs(AvClass.CoreLayer, self);
  });
}
