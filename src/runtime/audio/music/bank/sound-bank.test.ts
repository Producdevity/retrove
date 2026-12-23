import { expect, test } from "vite-plus/test";
import { tag } from "../../files/audio-file-format";
import { toolboxGuest } from "../../toolbox/testing/test-host";

const text = (value: string, size = value.length): number[] =>
  Array.from({ length: size }, (_, index) => (index < value.length ? value.charCodeAt(index) : 0));
const word = (value: number): number[] => [...new Uint8Array(Uint32Array.of(value).buffer)];
const chunk = (id: string, ...body: number[]): number[] => [
  ...text(id),
  ...word(body.length),
  ...body,
  ...(body.length % 2 ? [0] : []),
];
const list = (id: string, type: string, ...body: number[]) => chunk(id, ...text(type), ...body);
const preset = (name: string, program: number, bank: number): number[] => [
  ...text(name, 20),
  ...[program, 0, bank, 0],
  ...text("", 14),
];

async function describe(bytes: number[]) {
  const x = toolboxGuest();
  x.disk.files.set("/bank", Uint8Array.from(bytes));
  const name = await x.out("CopyNameFromSoundBank", x.text("/bank")),
    list = await x.out("CopyInstrumentInfoFromSoundBank", x.text("/bank"));
  expect(x.disk.open.size).toBe(0);
  return { name: x.cf.value(name), instruments: x.cf.value(list) };
}
const entry = (name: string, msb: number, lsb: number, program: number) =>
  new Map<string, string | number>([
    ["name", name],
    ["MSB", msb],
    ["LSB", lsb],
    ["program", program],
  ]);

test("the presets of a SoundFont are listed with their bank numbers", async () => {
  const records = [preset("Piano", 0, 0), preset("Kit", 8, 128), preset("Organ", 16, 3)];
  const bank = list(
    "RIFF",
    "sfbk",
    ...list("LIST", "INFO", ...chunk("ifil", 2, 0, 1, 0), ...chunk("INAM", ...text("My Bank\0"))),
    ...list("LIST", "pdta", ...chunk("phdr", ...[...records, preset("EOP", 0, 0)].flat())),
  );
  expect(await describe(bank)).toEqual({
    name: "My Bank",
    instruments: [entry("Piano", 121, 0, 0), entry("Kit", 120, 0, 8), entry("Organ", 121, 3, 16)],
  });
});

test("the instruments of a DLS file are listed", async () => {
  const instrument = (name: string, bank: number, program: number) =>
    list(
      "LIST",
      "ins ",
      ...chunk("insh", ...word(1), ...word(bank), ...word(program)),
      ...list("LIST", "INFO", ...chunk("INAM", ...text(name))),
    );
  const bank = list(
    "RIFF",
    "DLS ",
    ...list("LIST", "lins", ...instrument("Flute", 0x102, 73), ...instrument("Drums", 2 ** 31, 0)),
  );
  expect(await describe(bank)).toEqual({
    name: "",
    instruments: [entry("Flute", 1, 2, 73), entry("Drums", 120, 0, 0)],
  });
});

test("other files are refused", async () => {
  const x = toolboxGuest(),
    at = x.words(0);
  x.disk.files.set("/bank", Uint8Array.from(text("nothing of the kind")));
  expect(await x.call("CopyNameFromSoundBank", x.text("/bank"), at)).toBe(tag("dta?"));
  expect(await x.call("CopyInstrumentInfoFromSoundBank", x.text("/none"), at)).toBe(-43);
  expect(await x.call("CopyNameFromSoundBank", 0, at)).toBe(-50);
});
