import { expect, test } from "vite-plus/test";
import { doubleFromBits, floatBits } from "../../ios/abi/scalars";
import { AL, ALC, ALCError, ALError, DistanceModel, PCMFormat } from "./constants";
import { fixture } from "./testing/fixture";

const SCRATCH = 600;
const NAME = 40000;
const ints = (x: ReturnType<typeof fixture>, pointer: number, values: number[]) =>
  values.forEach((value, index) => x.view.setInt32(pointer + index * 4, value, true));
function source(x: ReturnType<typeof fixture>): number {
  x.call("_alGenSources", 1, 520);
  return x.view.getUint32(520, true);
}

test("OpenAL 1.1 defines no capabilities, so enable, disable and query raise AL_INVALID_ENUM", () => {
  const x = fixture();
  for (const name of ["_alEnable", "_alDisable", "_alIsEnabled"]) {
    x.call(name, 1);
    expect(x.call("_alGetError")).toBe(ALError.InvalidEnum);
  }
});

test("distance model, Doppler and speed of sound are validated and readable in every type", () => {
  const x = fixture();
  expect(x.call("_alGetInteger", AL.DistanceModel)).toBe(DistanceModel.InverseClamped);
  x.call("_alDistanceModel", DistanceModel.Linear);
  expect(x.call("_alGetInteger", AL.DistanceModel)).toBe(DistanceModel.Linear);
  x.call("_alDistanceModel", 0x1234);
  expect(x.call("_alGetError")).toBe(ALError.InvalidEnum);
  expect(x.call("_alGetInteger", AL.DistanceModel)).toBe(DistanceModel.Linear);
  x.call("_alDopplerFactor", floatBits(-1));
  expect(x.call("_alGetError")).toBe(ALError.InvalidValue);
  x.call("_alSpeedOfSound", floatBits(0));
  expect(x.call("_alGetError")).toBe(ALError.InvalidValue);
  x.call("_alSpeedOfSound", floatBits(500));
  x.call("_alDopplerFactor", floatBits(2));
  x.call("_alGetFloatv", AL.SpeedOfSound, SCRATCH);
  expect(x.view.getFloat32(SCRATCH, true)).toBe(500);
  x.call("_alGetIntegerv", AL.DopplerFactor, SCRATCH);
  expect(x.view.getInt32(SCRATCH, true)).toBe(2);
  x.call("_alGetDoublev", AL.SpeedOfSound, SCRATCH);
  expect(x.view.getFloat64(SCRATCH, true)).toBe(500);
  expect(x.call("_alGetFloat", AL.DopplerFactor)).toBe(floatBits(2));
  const double = x.call("_alGetDouble", AL.SpeedOfSound);
  expect(typeof double).toBe("bigint");
  expect(
    doubleFromBits(Number(BigInt(double ?? 0) & 0xffffffffn), Number(BigInt(double ?? 0) >> 32n)),
  ).toBe(500);
  x.view.setUint32(SCRATCH, 0xffffffff, true);
  x.call("_alGetBooleanv", AL.DopplerFactor, SCRATCH);
  expect(x.view.getUint8(SCRATCH)).toBe(1);
  expect(x.view.getUint8(SCRATCH + 1)).toBe(0xff);
  expect(x.call("_alGetBoolean", AL.SpeedOfSound)).toBe(1);
  expect(x.call("_alGetError")).toBe(0);
  x.call("_alGetIntegerv", 0x7777, SCRATCH);
  expect(x.call("_alGetError")).toBe(ALError.InvalidEnum);
  x.call("_alGetIntegerv", AL.DopplerFactor, 0);
  expect(x.call("_alGetError")).toBe(ALError.InvalidValue);
});

test("global state belongs to each context", () => {
  const x = fixture();
  x.call("_alDistanceModel", DistanceModel.None);
  const second = x.call("_alcCreateContext", x.device, 0);
  x.call("_alcMakeContextCurrent", Number(second));
  expect(x.call("_alGetInteger", AL.DistanceModel)).toBe(DistanceModel.InverseClamped);
});

test("alcGetEnumValue resolves names, tolerates unknown ones and rejects NULL", () => {
  const x = fixture();
  x.memory.set(new TextEncoder().encode("ALC_CAPTURE_SAMPLES\0"), NAME);
  expect(x.call("_alcGetEnumValue", 0, NAME)).toBe(ALC.CaptureSamples);
  x.memory.set(new TextEncoder().encode("ALC_NOPE\0"), NAME);
  expect(x.call("_alcGetEnumValue", 0, NAME)).toBe(0);
  expect(x.call("_alcGetError", 0)).toBe(0);
  x.call("_alcGetEnumValue", 0, 0);
  expect(x.call("_alcGetError", 0)).toBe(ALCError.InvalidValue);
  x.memory.set(new TextEncoder().encode("AL_SPEED_OF_SOUND\0"), NAME);
  expect(x.call("_alGetEnumValue", NAME)).toBe(AL.SpeedOfSound);
});

test("capture has no device: open returns NULL with ALC_INVALID_VALUE, the rest ALC_INVALID_DEVICE", () => {
  const x = fixture();
  expect(x.call("_alcCaptureOpenDevice", 0, 44100, PCMFormat.Mono16, 4096)).toBe(0);
  expect(x.call("_alcGetError", 0)).toBe(ALCError.InvalidValue);
  for (const name of ["_alcCaptureCloseDevice", "_alcCaptureStart", "_alcCaptureStop"]) {
    expect(x.call(name, 1234)).toBe(0);
    expect(x.call("_alcGetError", 0)).toBe(ALCError.InvalidDevice);
  }
  x.call("_alcCaptureSamples", 1234, SCRATCH, 8);
  expect(x.call("_alcGetError", 0)).toBe(ALCError.InvalidDevice);
});

test("buffers have no settable or float properties, and report integers through alGetBufferiv", () => {
  const x = fixture();
  x.call("_alGenBuffers", 1, 512);
  const buffer = x.view.getUint32(512, true);
  x.memory.fill(128, 2048, 4048);
  x.call("_alBufferData", buffer, PCMFormat.Mono8, 2048, 2000, 8000);
  x.call("_alGetBufferiv", buffer, AL.Frequency, SCRATCH);
  expect(x.view.getUint32(SCRATCH, true)).toBe(8000);
  expect(x.call("_alGetError")).toBe(0);
  x.call("_alBufferf", buffer, AL.Frequency, floatBits(1));
  expect(x.call("_alGetError")).toBe(ALError.InvalidEnum);
  x.call("_alBufferiv", buffer, AL.Frequency, 0);
  expect(x.call("_alGetError")).toBe(ALError.InvalidValue);
  x.call("_alBuffer3i", 999, AL.Frequency, 1, 2, 3);
  expect(x.call("_alGetError")).toBe(ALError.InvalidName);
  x.call("_alGetBufferf", buffer, AL.Frequency, SCRATCH);
  expect(x.call("_alGetError")).toBe(ALError.InvalidEnum);
  x.call("_alGetBuffer3f", buffer, AL.Frequency, SCRATCH, SCRATCH, SCRATCH);
  expect(x.call("_alGetError")).toBe(ALError.InvalidEnum);
  x.call("_alGetBufferiv", buffer, AL.Frequency, 0);
  expect(x.call("_alGetError")).toBe(ALError.InvalidValue);
});

test("source vector and integer properties round-trip through every accessor", () => {
  const x = fixture();
  const name = source(x);
  x.call("_alSource3i", name, AL.Position, 1, -2, 3);
  x.call("_alGetSource3f", name, AL.Position, SCRATCH, SCRATCH + 4, SCRATCH + 8);
  expect([0, 4, 8].map((o) => x.view.getFloat32(SCRATCH + o, true))).toEqual([1, -2, 3]);
  ints(x, SCRATCH, [4, 5, 6]);
  x.call("_alSourceiv", name, AL.Velocity, SCRATCH);
  x.call("_alGetSourcefv", name, AL.Velocity, SCRATCH + 32);
  expect([0, 4, 8].map((o) => x.view.getFloat32(SCRATCH + 32 + o, true))).toEqual([4, 5, 6]);
  x.call("_alGetSourceiv", name, AL.Position, SCRATCH + 64);
  expect([0, 4, 8].map((o) => x.view.getInt32(SCRATCH + 64 + o, true))).toEqual([1, -2, 3]);
  x.call("_alGetSource3i", name, AL.Velocity, SCRATCH + 96, SCRATCH + 100, SCRATCH + 104);
  expect([0, 4, 8].map((o) => x.view.getInt32(SCRATCH + 96 + o, true))).toEqual([4, 5, 6]);
  ints(x, SCRATCH, [1]);
  x.call("_alSourceiv", name, AL.Looping, SCRATCH);
  x.call("_alGetSourcefv", name, AL.Gain, SCRATCH + 32);
  expect(x.view.getFloat32(SCRATCH + 32, true)).toBe(1);
  x.call("_alGetSourceiv", name, AL.Looping, SCRATCH + 64);
  expect(x.view.getInt32(SCRATCH + 64, true)).toBe(1);
  expect(x.call("_alGetError")).toBe(0);
  x.call("_alGetSource3f", name, AL.Gain, SCRATCH, SCRATCH + 4, SCRATCH + 8);
  expect(x.call("_alGetError")).toBe(ALError.InvalidEnum);
  x.call("_alGetSourcefv", name, AL.Gain, 0);
  expect(x.call("_alGetError")).toBe(ALError.InvalidValue);
  x.call("_alSource3i", 777, AL.Position, 0, 0, 0);
  expect(x.call("_alGetError")).toBe(ALError.InvalidName);
});

test("the vector transport calls validate every name before acting", () => {
  const x = fixture();
  x.call("_alGenBuffers", 1, 512);
  const buffer = x.view.getUint32(512, true);
  x.memory.fill(128, 2048, 10048);
  x.call("_alBufferData", buffer, PCMFormat.Mono8, 2048, 8000, 8000);
  x.call("_alGenSources", 2, 520);
  const [a, b] = [x.view.getUint32(520, true), x.view.getUint32(524, true)];
  for (const name of [a, b]) x.call("_alSourcei", name, AL.Buffer, buffer);
  ints(x, SCRATCH, [a, b]);
  x.call("_alSourcePlayv", 2, SCRATCH);
  expect(x.calls.length).toBe(2);
  x.call("_alGetSourcei", a, AL.State, 700);
  expect(x.view.getUint32(700, true)).toBe(AL.Playing);
  x.call("_alSourcePausev", 2, SCRATCH);
  x.call("_alGetSourcei", b, AL.State, 700);
  expect(x.view.getUint32(700, true)).toBe(AL.Paused);
  x.call("_alSourceStopv", 2, SCRATCH);
  x.call("_alSourceRewindv", 2, SCRATCH);
  x.call("_alGetSourcei", b, AL.State, 700);
  expect(x.view.getUint32(700, true)).toBe(AL.Initial);
  ints(x, SCRATCH, [a, 9999]);
  x.call("_alSourcePlayv", 2, SCRATCH);
  expect(x.call("_alGetError")).toBe(ALError.InvalidName);
  x.call("_alGetSourcei", a, AL.State, 700);
  expect(x.view.getUint32(700, true)).toBe(AL.Initial);
  x.call("_alSourcePlayv", -1, SCRATCH);
  expect(x.call("_alGetError")).toBe(ALError.InvalidValue);
  x.call("_alSourcePlayv", 0, 0);
  expect(x.call("_alGetError")).toBe(0);
});

test("integer listener forms cover vectors only", () => {
  const x = fixture();
  x.call("_alListener3i", AL.Position, 1, 2, 3);
  x.call("_alGetListener3i", AL.Position, 900, 904, 908);
  expect([900, 904, 908].map((p) => x.view.getInt32(p, true))).toEqual([1, 2, 3]);
  ints(x, 700, [0, 0, 1, 0, 1, 0]);
  x.call("_alListeneriv", AL.Orientation, 700);
  x.call("_alGetListeneriv", AL.Orientation, 800);
  expect([0, 4, 8, 12, 16, 20].map((o) => x.view.getInt32(800 + o, true))).toEqual([
    0, 0, 1, 0, 1, 0,
  ]);
  x.call("_alGetListenerfv", AL.Position, 1000);
  expect(x.view.getFloat32(1000, true)).toBe(1);
  expect(x.call("_alGetError")).toBe(0);
  x.call("_alListeneri", AL.Gain, 1);
  expect(x.call("_alGetError")).toBe(ALError.InvalidEnum);
  x.call("_alListener3i", AL.Gain, 1, 1, 1);
  expect(x.call("_alGetError")).toBe(ALError.InvalidEnum);
  x.call("_alGetListeneri", AL.Gain, 900);
  expect(x.call("_alGetError")).toBe(ALError.InvalidEnum);
  x.call("_alGetListeneriv", AL.Position, 0);
  expect(x.call("_alGetError")).toBe(ALError.InvalidValue);
});

test("sources play with the distance model chosen when they start", () => {
  const x = fixture();
  x.call("_alGenBuffers", 1, 512);
  const buffer = x.view.getUint32(512, true),
    name = source(x);
  x.call("_alBufferData", buffer, PCMFormat.Mono8, 2048, 2000, 8000);
  x.call("_alSourcei", name, AL.Buffer, buffer);
  x.call("_alDistanceModel", DistanceModel.LinearClamped);
  x.call("_alSourcePlay", name);
  expect(x.calls.at(-1)?.distanceModel).toBe(DistanceModel.LinearClamped);
});
