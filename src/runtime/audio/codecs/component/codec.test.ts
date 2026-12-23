import { readFile } from "node:fs/promises";
import { expect, test } from "vite-plus/test";
import { adtsFrame } from "../../files/stream/frames";
import { tag } from "../../files/audio-file-format";
import { CodecFunctions } from "../../toolbox/names";
import { toolboxGuest, type ToolboxGuest } from "../../toolbox/testing/test-host";
import { IMA4Decoder } from "../ima4";
import { codecFunctions } from "./functions";

const packed = { format: tag("ima4"), flags: 0, frameBytes: 0, bits: 0 };

/** Two mono IMA4 packets that move the sample around. */
const PACKETS = Uint8Array.from({ length: 68 }, (_, index) =>
  index % 34 < 2 ? 0 : (index * 37) & 255,
);
async function imaCodec(x: ToolboxGuest): Promise<number> {
  const codec = await x.unit("adec", "ima4"),
    input = x.describe({ ...packed, packetBytes: 34, packetFrames: 64 });
  expect(await x.call("AudioCodecInitialize", codec, input, x.describe({}), 0, 0)).toBe(0);
  return codec;
}
function appendTo(
  x: ToolboxGuest,
  codec: number,
  data: Uint8Array,
  packets: number,
  described = 0,
) {
  const counts = x.words(data.length, packets);
  return x
    .call("AudioCodecAppendInputData", codec, x.bytes(data), counts, counts + 4, described)
    .then((status) => [status, x.word(counts), x.word(counts + 4)]);
}
async function produce(x: ToolboxGuest, codec: number, frames: number, frameBytes = 2) {
  const data = x.alloc(frames * frameBytes),
    counts = x.words(frames * frameBytes, frames, 0);
  const status = await x.call(
    ...([
      "AudioCodecProduceOutputPackets",
      codec,
      data,
      counts,
      counts + 4,
      0,
      counts + 8,
    ] as const),
  );
  expect(status).toBe(0);
  const made = x.word(counts + 4);
  expect(x.word(counts)).toBe(made * frameBytes);
  return { made, status: x.word(counts + 8), bytes: x.cpu.read(data, made * frameBytes) };
}

test("the names that load on demand are what the module has", () => {
  expect(Object.keys(codecFunctions(toolboxGuest().host)).sort()).toEqual(
    [...CodecFunctions].sort(),
  );
});

test("a decoder gives out the frames of its packets and says when it needs more", async () => {
  const x = toolboxGuest(),
    codec = await imaCodec(x),
    decoded = new IMA4Decoder(1).decode(PACKETS) ?? new Float32Array(),
    expected = Int16Array.from(decoded, (value) => Math.round(value * 32768));
  expect(await appendTo(x, codec, PACKETS, 2)).toEqual([0, 68, 2]);
  const first = await produce(x, codec, 100),
    second = await produce(x, codec, 100);
  expect([first.made, first.status, second.made, second.status]).toEqual([100, 3, 28, 4]);
  expect([...first.bytes, ...second.bytes]).toEqual([...new Uint8Array(expected.buffer)]);
  await appendTo(x, codec, new Uint8Array(), 0);
  expect(await produce(x, codec, 1)).toMatchObject({ made: 0, status: 5 });
  expect(await x.call("AudioCodecReset", codec)).toBe(0);
  expect((await produce(x, codec, 1)).status).toBe(4);
});

test("AAC packets with descriptions decode, also into planar buffers", async () => {
  const x = toolboxGuest(),
    file = new Uint8Array(
      await readFile(new URL("../../../../../tests/fixtures/audio/mono.aac", import.meta.url)),
    ),
    codec = await x.unit("adec", "aac ");
  const first = adtsFrame(file, 0);
  if (!first) throw new Error("no frame");
  const packet = file.slice(first.headerBytes, first.bytes),
    input = x.describe({ format: tag("aac "), rate: 22050, flags: 0, packetFrames: 1024, bits: 0 }),
    output = x.describe({ rate: 22050, bits: 32, flags: 41 });
  expect(await x.call("AudioCodecInitialize", codec, input, output, 0, 0)).toBe(0);
  expect(await appendTo(x, codec, packet, 1)).toEqual([-50, packet.length, 1]);
  const described = x.words(0, 0, 0, packet.length);
  expect(await appendTo(x, codec, packet, 1, described)).toEqual([0, packet.length, 1]);
  const list = x.list(1, new Uint8Array(8192)),
    counts = x.words(2048, 0);
  const status = await x.call(
    ...(["AudioCodecProduceOutputBufferList", codec, list, counts, 0, counts + 4] as const),
  );
  expect([status, x.word(counts), x.word(counts + 4), x.word(list + 8)]).toEqual([
    0, 1024, 4, 4096,
  ]);
});

test("properties describe the codec and are fixed once it is initialized", async () => {
  const x = toolboxGuest(),
    codec = await x.unit("adec", "ima4");
  const get = async (id: string) => {
    const size = x.words(400),
      data = x.alloc(400);
    expect(await x.call("AudioCodecGetProperty", codec, tag(id), size, data)).toBe(0);
    return { size: x.word(size), data };
  };
  const word = async (id: string) => x.word((await get(id)).data);
  expect(await word("pakf")).toBe(64);
  expect(await word("init")).toBe(0);
  expect((await get("ofm#")).size).toBe(80);
  expect(x.cf.value(await word("lfor"))).toBe("IMA 4:1 Decoder");
  const set = (id: string, at: number, size: number) =>
    x.call("AudioCodecSetProperty", codec, tag(id), size, at);
  const input = x.describe({ ...packed, packetBytes: 34, packetFrames: 64 });
  expect(await set("ifmt", x.describe({}), 40)).toBe(tag("!dat"));
  expect(await set("ifmt", input, 40)).toBe(0);
  expect(await x.call("AudioCodecInitialize", codec, 0, 0, 0, 0)).toBe(0);
  expect(await word("init")).toBe(1);
  expect(await set("ifmt", input, 40)).toBe(tag("nope"));
  expect(await set("zzzz", input, 40)).toBe(tag("who?"));
  expect(await x.call("AudioCodecInitialize", codec, 0, 0, 0, 0)).toBe(tag("!stt"));
  expect(await x.call("AudioCodecUninitialize", codec)).toBe(0);
  expect(await x.call("AudioCodecReset", codec)).toBe(tag("!stt"));
});

test("codec components are found, are no audio units and end with their instance", async () => {
  const x = toolboxGuest(),
    find = (type: string, subtype: string) =>
      x.call("AudioComponentFindNext", 0, x.description(type, subtype));
  expect(await find("adec", "aac ")).not.toBe(0);
  expect(await find("adec", "alac")).toBe(0);
  expect(await find("aenc", "aac ")).toBe(0);
  const codec = await x.unit("adec", ".mp3");
  expect(await x.call("AudioComponentInstanceGetComponent", codec)).toBe(tag(".mp3"));
  expect(await x.call("AudioComponentInstanceCanDo", codec, 4)).toBe(1);
  expect(await x.call("AudioUnitInitialize", codec)).toBe(-50);
  expect(await x.call("AudioComponentInstanceDispose", codec)).toBe(0);
  expect(await x.call("AudioCodecReset", codec)).toBe(-50);
  const graph = await x.out("NewAUGraph");
  expect(await x.call("AUGraphAddNode", graph, x.description("adec", "aac "), x.words(0))).toBe(
    -10864,
  );
});
