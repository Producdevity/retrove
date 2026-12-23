import { bytesView, tag } from "../../files/audio-file-format";
import { AudioFileError, AudioFileStatus } from "../../files/types";

const CHUNK_BYTES = 8;
const FORM_BYTES = 4;
/** One record of an SF2 "phdr" chunk. */
const Preset = { Bytes: 38, Name: 20, Program: 20, Bank: 22 } as const;
/** The "insh" chunk of a DLS instrument. */
const Instrument = { Bank: 4, Program: 8 } as const;
const PERCUSSION_BANK = 128;
/** kAUSampler_DefaultMelodicBankMSB and kAUSampler_DefaultPercussionBankMSB. */
const BankSelect = { Melodic: 0x79, Percussion: 0x78 } as const;
const DLS_PERCUSSION = 0x80000000;
const BYTE_BITS = 8;
const DATA_MASK = 0x7f;

export interface BankInstrument {
  readonly name: string;
  readonly msb: number;
  readonly lsb: number;
  readonly program: number;
}
export interface SoundBank {
  readonly name: string;
  readonly instruments: BankInstrument[];
}
interface Chunk {
  /** The type of a list in place of "LIST" and "RIFF". */
  readonly id: number;
  readonly data: Uint8Array;
}

/** The chunks in a list; their sizes are little-endian and their ends even. */
function chunks(bytes: Uint8Array): Chunk[] {
  const view = bytesView(bytes),
    found: Chunk[] = [];
  for (let at = 0; at + CHUNK_BYTES <= bytes.length;) {
    const id = view.getUint32(at),
      size = view.getUint32(at + FORM_BYTES, true),
      data = bytes.subarray(at + CHUNK_BYTES, at + CHUNK_BYTES + size),
      list = (id === tag("LIST") || id === tag("RIFF")) && data.length >= FORM_BYTES;
    found.push(
      list ? { id: bytesView(data).getUint32(0), data: data.subarray(FORM_BYTES) } : { id, data },
    );
    at += CHUNK_BYTES + size + (size & 1);
  }
  return found;
}
const child = (parent: Uint8Array, id: string): Uint8Array | undefined =>
  chunks(parent).find((chunk) => chunk.id === tag(id))?.data;

function text(bytes: Uint8Array | undefined): string {
  if (!bytes) return "";
  const end = bytes.indexOf(0);
  return new TextDecoder("latin1").decode(end < 0 ? bytes : bytes.subarray(0, end)).trim();
}

function presets(records: Uint8Array): BankInstrument[] {
  const view = bytesView(records),
    // The last record only marks the end.
    count = Math.max(0, Math.floor(records.length / Preset.Bytes) - 1);
  return Array.from({ length: count }, (_, index) => {
    const at = index * Preset.Bytes,
      bank = view.getUint16(at + Preset.Bank, true),
      percussion = bank === PERCUSSION_BANK;
    return {
      name: text(records.subarray(at, at + Preset.Name)),
      msb: percussion ? BankSelect.Percussion : BankSelect.Melodic,
      lsb: percussion ? 0 : bank & DATA_MASK,
      program: view.getUint16(at + Preset.Program, true),
    };
  });
}
function dlsInstrument(data: Uint8Array): BankInstrument[] {
  const header = child(data, "insh");
  if (!header || header.length < Instrument.Program + FORM_BYTES) return [];
  const view = bytesView(header),
    bank = view.getUint32(Instrument.Bank, true),
    percussion = (bank & DLS_PERCUSSION) !== 0;
  return [
    {
      name: text(child(child(data, "INFO") ?? new Uint8Array(), "INAM")),
      msb: percussion
        ? BankSelect.Percussion
        : (bank >> BYTE_BITS) & DATA_MASK || BankSelect.Melodic,
      lsb: bank & DATA_MASK,
      program: view.getUint32(Instrument.Program, true) & DATA_MASK,
    },
  ];
}

/** Reads the names in a SoundFont 2 or DLS file. */
export function readSoundBank(bytes: Uint8Array): SoundBank {
  const [form] = chunks(bytes),
    name = form && text(child(child(form.data, "INFO") ?? new Uint8Array(), "INAM"));
  if (form?.id === tag("sfbk")) {
    const records = child(child(form.data, "pdta") ?? new Uint8Array(), "phdr");
    return { name: name ?? "", instruments: presets(records ?? new Uint8Array()) };
  }
  if (form?.id !== tag("DLS ")) throw new AudioFileError(AudioFileStatus.Invalid);
  const instruments = chunks(child(form.data, "lins") ?? new Uint8Array());
  return {
    name: name ?? "",
    instruments: instruments
      .filter((chunk) => chunk.id === tag("ins "))
      .flatMap((chunk) => dlsInstrument(chunk.data)),
  };
}
