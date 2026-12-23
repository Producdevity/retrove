import { expect, test } from "vite-plus/test";
import type { MediaFixture } from "../../../../../tests/objc/media-fixture.mjs";
import { streamDescription } from "../../../audio/files/audio-file-format";
import { code, constantText, dictionary, guestMedia, time, timeOf } from "../testing/test-host";

const FROM_SETS = "_CMVideoFormatDescriptionCreateFromH264ParameterSets";
const GET_SET = "_CMVideoFormatDescriptionGetH264ParameterSetAtIndex";
/** Parameter sets that x264 wrote for a 1280 by 720 movie in the high profile. */
const HIGH_SEQUENCE = [
  ...[0x67, 0x64, 0, 0x1f, 0xac, 0xd9, 0x40, 0x50, 5, 0xbb, 1, 0x10, 0, 0, 3, 0, 0x10, 0, 0, 3],
  ...[3, 0xc0, 0xf1, 0x83, 0x19, 0x60],
];
const PICTURE = [0x68, 0xeb, 0xe3, 0xcb, 0x22, 0xc0];

/** A sequence parameter set from [value, bits] pairs; pairs without bits are Exp-Golomb coded. */
function sequence(profile: number, ...fields: readonly (readonly number[])[]): number[] {
  const bits = fields
    .map(([value = 0, count]) => {
      const text = (count === undefined ? value + 1 : value).toString(2);
      return count === undefined ? "0".repeat(text.length - 1) + text : text.padStart(count, "0");
    })
    .join("");
  const whole = `${bits}1`.padEnd(Math.ceil((bits.length + 1) / 8) * 8, "0");
  return [0x67, profile, 0, 30, ...(whole.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2))];
}
/** 720 by 480 interlaced, cropped by 8 rows, 40:33 pixels, SMPTE C, full range, chroma at top left. */
const INTERLACED = sequence(
  77,
  ...[[0], [0], [2], [2], [0, 1], [44], [14], [0, 1], [0, 1], [1, 1], [1, 1], [0], [0], [0], [2]],
  ...[
    [1, 1],
    [1, 1],
    [5, 8],
    [0, 1],
    [1, 1],
    [5, 3],
    [1, 1],
    [1, 1],
    [6, 8],
    [7, 8],
    [6, 8],
  ],
  ...[[1, 1], [2], [4], [0, 1]],
);

function fromSets(x: MediaFixture, sets: readonly (readonly number[])[], lengthSize = 4) {
  const pointers = x.words(...sets.map((set) => x.bytes(...set))),
    sizes = x.words(...sets.map(({ length }) => length));
  return x.create(FROM_SETS, 0, sets.length, pointers, sizes, lengthSize);
}
async function extension(x: MediaFixture, format: number, name: string): Promise<string> {
  const key = x.constant(`kCMFormatDescriptionExtension_${name}`),
    value = await x.f("_CMFormatDescriptionGetExtension", format, key);
  return value ? x.text(await x.send(value, "description")) : "";
}
async function dimensions(x: MediaFixture, format: number): Promise<number[]> {
  const out = x.words(0, 0);
  await x.f("_CMVideoFormatDescriptionGetDimensions", out, format);
  return x.readWords(out, 2);
}

test("H.264 parameter sets describe a movie and come back out of it", async (t) => {
  const x = await guestMedia(t),
    format = await fromSets(x, [HIGH_SEQUENCE, PICTURE]);
  expect(await x.f("_CMFormatDescriptionGetMediaSubType", format)).toBe(code("avc1"));
  const [pointer, length, count, header] = [x.words(0), x.words(0), x.words(0), x.words(0)];
  expect(await x.status(GET_SET, format, 0, pointer, length, count, header)).toBe(0);
  expect(x.get(x.read(pointer), x.read(length))).toEqual(HIGH_SEQUENCE);
  expect([x.read(count), x.read(header)]).toEqual([2, 4]);
  expect(await x.status(GET_SET, format, 1, pointer, length, 0, 0)).toBe(0);
  expect(x.get(x.read(pointer), x.read(length))).toEqual(PICTURE);
  expect(await x.status(GET_SET, format, 2, pointer, length, 0, 0)).toBe(-12710);
  expect(await dimensions(x, format)).toEqual([1280, 720]);
  const bare = await x.create("_CMVideoFormatDescriptionCreate", 0, code("avc1"), 16, 16, 0);
  expect(await x.status(GET_SET, bare, 0, pointer, length, 0, 0)).toBe(-12718);
});

test("usability information becomes format description extensions", async (t) => {
  const x = await guestMedia(t),
    format = await fromSets(x, [INTERLACED, PICTURE], 2);
  expect(await dimensions(x, format)).toEqual([720, 472]);
  expect(await extension(x, format, "ColorPrimaries")).toBe("SMPTE_C");
  expect(await extension(x, format, "TransferFunction")).toBe("SMPTE_240M_1995");
  expect(await extension(x, format, "YCbCrMatrix")).toBe("ITU_R_601_4");
  expect(await extension(x, format, "ChromaLocationTopField")).toBe("TopLeft");
  expect(await extension(x, format, "ChromaLocationBottomField")).toBe("BottomLeft");
  expect(await extension(x, format, "FullRangeVideo")).toBe("1");
  expect(await extension(x, format, "PixelAspectRatio")).toMatch(/40[^]*33/);
});

test("unusable parameter sets are refused", async (t) => {
  const x = await guestMedia(t);
  expect(await fromSets(x, [HIGH_SEQUENCE])).toBe(-12710);
  expect(await fromSets(x, [HIGH_SEQUENCE.slice(0, 6), PICTURE])).toBe(-12710);
  expect(await fromSets(x, [HIGH_SEQUENCE, PICTURE, [0x65, 1]])).toBe(-12710);
  expect(await fromSets(x, [HIGH_SEQUENCE, PICTURE], 3)).toBe(-12710);
});

test("time code descriptions keep their frames", async (t) => {
  const x = await guestMedia(t);
  const make = (duration: readonly number[], quanta: number) =>
    x.create("_CMTimeCodeFormatDescriptionCreate", 0, code("tmcd"), ...duration, quanta, 1, 0);
  const format = await make(time(1001, 30000), 30);
  expect(await x.f("_CMFormatDescriptionGetMediaType", format)).toBe(code("tmcd"));
  expect(await timeOf(x, "_CMTimeCodeFormatDescriptionGetFrameDuration", format)).toBeCloseTo(
    0.0333667,
  );
  expect(await x.f("_CMTimeCodeFormatDescriptionGetFrameQuanta", format)).toBe(30);
  expect(await x.f("_CMTimeCodeFormatDescriptionGetTimeCodeFlags", format)).toBe(1);
  expect(await x.f("_CFEqual", format, await make(time(1001, 30000), 30))).toBe(1);
  expect(await x.f("_CFEqual", format, await make(time(1, 25), 25))).toBe(0);
  expect(await make(time(1, 25), 0)).toBe(-12710);
});

test("metadata descriptions number their keys", async (t) => {
  const x = await guestMedia(t);
  const field = (name: string) => constantText(x, `kCMMetadataFormatDescriptionKey_${name}`);
  const [space, value, id] = [
    await field("Namespace"),
    await field("Value"),
    await field("LocalID"),
  ];
  const text = await x.str("com.example"),
    first = await dictionary(x, { [space]: text, [value]: await x.str("a") }),
    second = await dictionary(x, {
      ...{ [space]: text, [value]: await x.str("b") },
      [id]: await x.number(1),
    });
  const keys = await x.array([first, second]);
  const format = await x.create(
    "_CMMetadataFormatDescriptionCreateWithKeys",
    ...[0, code("mebx"), keys],
  );
  const key = await x.f("_CMMetadataFormatDescriptionGetKeyWithLocalID", format, 2);
  expect(await x.text(await x.send(key, "objectForKey:", await x.str(value)))).toBe("a");
  expect(await x.f("_CMMetadataFormatDescriptionGetKeyWithLocalID", format, 9)).toBe(0);
  const broken = await x.array([await dictionary(x, { [space]: text })]);
  expect(await x.create("_CMMetadataFormatDescriptionCreateWithKeys", 0, 1, broken)).toBe(-12710);
});

test("a summary keeps what audio descriptions share", async (t) => {
  const x = await guestMedia(t);
  const make = (rate: number) => {
    const description = streamDescription({
      format: code("aac "),
      rate,
      flags: 0,
      packetBytes: 0,
      packetFrames: 1024,
      frameBytes: 0,
      channels: 2,
      bits: 0,
    });
    const at = x.bytes(...description);
    return x.create("_CMAudioFormatDescriptionCreate", 0, at, 0, 0, 0, 0, 0);
  };
  const list = await x.array([await make(44100), await make(48000)]),
    summary = await x.create("_CMAudioFormatDescriptionCreateSummary", 0, list, 0),
    basic = await x.f("_CMAudioFormatDescriptionGetStreamBasicDescription", summary);
  const bytes = Uint8Array.from(x.get(basic, 32)),
    view = new DataView(bytes.buffer);
  expect([view.getFloat64(0, true), view.getUint32(8, true), view.getUint32(28, true)]).toEqual([
    0,
    code("aac "),
    2,
  ]);
  const none = await x.array([]);
  expect(await x.create("_CMAudioFormatDescriptionCreateSummary", 0, none, 0)).toBe(-12710);
});
