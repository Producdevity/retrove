import { ExceptionName, GuestRaise } from "../foundation/exceptions";
import { Argument } from "../objc/host";
import type { HostMethod } from "../objc/host";
import { replyLater } from "../services/host";
import {
  AV_ERROR_DOMAIN,
  AvClass,
  AvError,
  Authorization,
  CapturePreset,
  DEFAULT_PRESET,
  Gravity,
} from "./constants";
import type { AvHost } from "./host";

const PRESETS: readonly string[] = CapturePreset;
const GRAVITIES: readonly string[] = Object.values(Gravity);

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
  host.hostClass(AvClass.CaptureInput, AvClass.Object);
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
  const presets = new Map<number, string>();
  const method = (selector: string, implementation: HostMethod) =>
    host.method(AvClass.CaptureSession, false, selector, implementation);
  for (const selector of ["canAddInput:", "canAddOutput:", "isRunning", "isInterrupted"])
    method(selector, () => 0);
  for (const selector of ["addInput:", "addOutput:"])
    method(selector, () => {
      throw new GuestRaise(
        ExceptionName.InvalidArgument,
        "Capture session has no device that can supply or take this connection",
      );
    });
  for (const selector of [
    "removeInput:",
    "removeOutput:",
    "beginConfiguration",
    "commitConfiguration",
    "startRunning",
    "stopRunning",
  ])
    method(selector, () => undefined);
  method("inputs", () => host.array([]));
  method("outputs", () => host.array([]));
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
  method("dealloc", (self) => {
    presets.delete(self);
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
  method("session", (self) => sessions.get(self) ?? 0);
  method("setSession:", (self, args) => attach(self, args(Argument.First)));
  method("videoGravity", (self) => host.constant(gravities.get(self) ?? Gravity.ResizeAspect));
  method("setVideoGravity:", (self, args) => {
    const gravity = host.text(args(Argument.First));
    if (!GRAVITIES.includes(gravity))
      throw new GuestRaise(ExceptionName.InvalidArgument, `Invalid video gravity ${gravity}`);
    gravities.set(self, gravity);
  });
  method("dealloc", async (self) => {
    const session = sessions.get(self) ?? 0;
    sessions.delete(self);
    gravities.delete(self);
    if (session) await host.release(session);
    await host.deallocAs(AvClass.CoreLayer, self);
  });
}
