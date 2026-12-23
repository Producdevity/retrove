const Sfnt = {
  Header: 12,
  Count: 4,
  Record: 16,
  Offset: 8,
  Length: 12,
  NameTag: 0x6e616d65,
} as const;
const Name = { Header: 6, Count: 2, Storage: 4, Record: 12, Id: 6, Length: 8, Offset: 10 } as const;
const FontName = { Family: 1, Full: 4, PostScript: 6 } as const;
/** What the name IDs that find a font stand for. */
const KINDS: ReadonlyMap<number, keyof FontNames> = new Map([
  [FontName.Family, "family"],
  [FontName.Full, "full"],
  [FontName.PostScript, "postScript"],
]);
const Platform = { Unicode: 0, Macintosh: 1, Windows: 3 } as const;
/** The names a font file has in its languages, by kind. */
export interface FontNames {
  readonly postScript: readonly string[];
  readonly full: readonly string[];
  readonly family: readonly string[];
}
const ENCODING_OFFSET = 2;
const WindowsEncoding = { Symbol: 0, Bmp: 1, Full: 10 } as const;
const WINDOWS_UNICODE = new Set<number>(Object.values(WindowsEncoding));
const utf16 = new TextDecoder("utf-16be", { fatal: true });
const macintosh = new TextDecoder("macintosh", { fatal: true });
function region(bytes: Uint8Array, offset: number, length: number): Uint8Array {
  if (offset < 0 || length < 0 || offset + length > bytes.byteLength)
    throw new Error("Invalid font table bounds.");
  return bytes.subarray(offset, offset + length);
}
function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
function nameTable(bytes: Uint8Array): Uint8Array | undefined {
  const header = view(region(bytes, 0, Sfnt.Header));
  const count = header.getUint16(Sfnt.Count);
  for (let index = 0; index < count; index++) {
    const record = view(region(bytes, Sfnt.Header + index * Sfnt.Record, Sfnt.Record));
    if (record.getUint32(0) === Sfnt.NameTag)
      return region(bytes, record.getUint32(Sfnt.Offset), record.getUint32(Sfnt.Length));
  }
  return undefined;
}
function nameDecoder(platform: number, encoding: number): TextDecoder | undefined {
  if (
    platform === Platform.Unicode ||
    (platform === Platform.Windows && WINDOWS_UNICODE.has(encoding))
  )
    return utf16;
  return platform === Platform.Macintosh && encoding === 0 ? macintosh : undefined;
}
/** Undefined when `read` runs into bytes that are not there or not text. */
function readable<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}
/** The names of a font; those that cannot be read are left out, as a font draws without them. */
export function fontNames(bytes: Uint8Array): FontNames {
  const names = {
    postScript: new Set<string>(),
    full: new Set<string>(),
    family: new Set<string>(),
  };
  const table = readable(() => nameTable(bytes)),
    header = table && readable(() => view(region(table, 0, Name.Header)));
  const count = header?.getUint16(Name.Count) ?? 0,
    start = header?.getUint16(Name.Storage) ?? 0;
  for (let index = 0; table && index < count; index++) {
    const record = readable(() =>
      view(region(table, Name.Header + index * Name.Record, Name.Record)),
    );
    if (!record) break;
    const kind = KINDS.get(record.getUint16(Name.Id)),
      decoder = nameDecoder(record.getUint16(0), record.getUint16(ENCODING_OFFSET));
    if (!kind || !decoder) continue;
    const at = start + record.getUint16(Name.Offset),
      length = record.getUint16(Name.Length);
    const name = readable(() => decoder.decode(region(table, at, length)).trim());
    if (name) names[kind].add(name);
  }
  return { postScript: [...names.postScript], full: [...names.full], family: [...names.family] };
}
