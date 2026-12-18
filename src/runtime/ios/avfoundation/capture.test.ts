import { expect, test } from "vite-plus/test";
import { floatFromBits } from "../abi/scalars";
import { Authorization } from "./constants";
import { setup } from "./test-host";
import type { Harness } from "./test-host";

const VIDEO = "vide";
const AUDIO = "soun";

const device = (x: Harness, selector: string, type = VIDEO) =>
  x.callClass("AVCaptureDevice", selector, x.string(type));

test("no capture device exists to list or pick", async () => {
  const x = setup();
  expect(x.arrays.get(Number(await x.callClass("AVCaptureDevice", "devices")))).toEqual([]);
  expect(x.arrays.get(Number(await device(x, "devicesWithMediaType:")))).toEqual([]);
  expect(await device(x, "defaultDeviceWithMediaType:")).toBe(0);
  expect(await device(x, "defaultDeviceWithMediaType:", AUDIO)).toBe(0);
});

test("camera and microphone access are reported denied", async () => {
  const x = setup();
  expect(await device(x, "authorizationStatusForMediaType:")).toBe(Authorization.Denied);
  expect(await device(x, "authorizationStatusForMediaType:", AUDIO)).toBe(Authorization.Denied);
});

test("requesting access answers no on a later turn", async () => {
  const x = setup();
  await x.callClass(
    "AVCaptureDevice",
    "requestAccessForMediaType:completionHandler:",
    x.string(VIDEO),
    0x500,
  );
  expect(x.called).toEqual([]);
  await x.settle();
  expect(x.called).toEqual([{ block: 0x500 + 0x10000, args: [0] }]);
});

test("a device input cannot be made and reports the device as not connected", async () => {
  const x = setup();
  const slot = 0x60;
  expect(await x.callClass("AVCaptureDeviceInput", "deviceInputWithDevice:error:", 0, slot)).toBe(
    0,
  );
  expect(x.errors.get(x.memory.get(slot) ?? 0)).toEqual({
    code: -11814,
    domain: "AVFoundationErrorDomain",
  });
});

const session = (x: Harness) => x.object("AVCaptureSession");

test("a capture session never runs and accepts no connections", async () => {
  const x = setup();
  const pointer = session(x);
  expect(await x.call(pointer, "canAddInput:", 0x1)).toBe(0);
  expect(await x.call(pointer, "canAddOutput:", 0x1)).toBe(0);
  expect(await x.call(pointer, "startRunning")).toBeUndefined();
  expect(await x.call(pointer, "isRunning")).toBe(0);
  expect(x.arrays.get(Number(await x.call(pointer, "inputs")))).toEqual([]);
  await expect(Promise.resolve(x.call(pointer, "addInput:", 0x1))).rejects.toThrow(/no device/);
  expect(x.posted).toEqual([]);
});

test("a session preset can be read and changed to a known preset only", async () => {
  const x = setup();
  const pointer = session(x);
  expect(x.text(Number(await x.call(pointer, "sessionPreset")))).toBe("AVCaptureSessionPresetHigh");
  const low = x.string("AVCaptureSessionPresetLow");
  expect(await x.call(pointer, "canSetSessionPreset:", low)).toBe(1);
  await x.call(pointer, "setSessionPreset:", low);
  expect(x.text(Number(await x.call(pointer, "sessionPreset")))).toBe("AVCaptureSessionPresetLow");
  expect(await x.call(pointer, "canSetSessionPreset:", x.string("nope"))).toBe(0);
  await expect(
    Promise.resolve(x.call(pointer, "setSessionPreset:", x.string("nope"))),
  ).rejects.toThrow();
});

test("a preview layer holds its session and gravity", async () => {
  const x = setup();
  const pointer = x.object("AVCaptureVideoPreviewLayer");
  const target = session(x);
  await x.call(pointer, "setSession:", target);
  expect(await x.call(pointer, "session")).toBe(target);
  expect(x.text(Number(await x.call(pointer, "videoGravity")))).toBe(
    "AVLayerVideoGravityResizeAspect",
  );
  await x.call(pointer, "dealloc");
  expect(x.released).toContain(target);
  expect(x.deallocated).toEqual([["CALayer", pointer]]);
});

test("a recorder initializes but refuses to record without microphone permission", async () => {
  const x = setup();
  const pointer = x.object("AVAudioRecorder");
  const url = x.bundleURL();
  const error = 0x70;
  expect(await x.call(pointer, "initWithURL:settings:error:", url, 0, error)).toBe(pointer);
  expect(x.memory.get(error)).toBe(0);
  expect(await x.call(pointer, "url")).toBe(url);
  for (const selector of ["prepareToRecord", "record", "isRecording", "deleteRecording"])
    expect(await x.call(pointer, selector), selector).toBe(0);
  expect(await x.call(pointer, "recordForDuration:", 0, 0x3ff00000)).toBe(0);
  expect(await x.call(pointer, "recordAtTime:forDuration:", 0, 0, 0, 0)).toBe(0);
  expect(await x.call(pointer, "isRecording")).toBe(0);
});

test("a recorder meters silence", async () => {
  const x = setup();
  const pointer = x.object("AVAudioRecorder");
  await x.call(pointer, "initWithURL:settings:error:", x.bundleURL(), 0, 0);
  await x.call(pointer, "setMeteringEnabled:", 1);
  expect(await x.call(pointer, "isMeteringEnabled")).toBe(1);
  await x.call(pointer, "updateMeters");
  expect(floatFromBits(Number(await x.call(pointer, "peakPowerForChannel:", 0)))).toBe(-160);
  expect(floatFromBits(Number(await x.call(pointer, "averagePowerForChannel:", 0)))).toBe(-160);
});

test("a recorder releases its URL when it goes", async () => {
  const x = setup();
  const pointer = x.object("AVAudioRecorder");
  const url = x.bundleURL();
  await x.call(pointer, "initWithURL:settings:error:", url, 0, 0);
  await x.call(pointer, "dealloc");
  expect(x.released).toContain(url);
});
