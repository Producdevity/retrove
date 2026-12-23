import { zlibCompress } from "../../../formats/image/deflate";
import { textBytes } from "../file/characters";
import { ByteList } from "../file/join";
import type { PdfDictionary, PdfObject, PdfReference } from "../file/objects";
import type { Security } from "../file/security";
import { array, dictionary, integer, name, reference, string, writeObject } from "./objects";

/** The second line tells other programs that the file is not text. */
const HEADER = "%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n";
const OFFSET_DIGITS = 10;
const MAX_FILE = 0x4000_0000;

export interface Trailer {
  readonly root: PdfReference;
  readonly info: PdfReference;
  readonly id: Uint8Array;
  readonly encryption: { readonly security: Security; readonly entries: PdfDictionary } | undefined;
}
/** Collects the numbered objects of a new file. */
export class PdfFile {
  private readonly objects: PdfObject[] = [];
  add(object: PdfObject): PdfReference {
    return reference(this.objects.push(object));
  }
  /** A number for an object that is still to come. */
  reserve(): PdfReference {
    return this.add({ kind: "null" });
  }
  set(at: PdfReference, object: PdfObject): void {
    this.objects[at.number - 1] = object;
  }
  addStream(bytes: Uint8Array, entries: Readonly<Record<string, PdfObject>> = {}): PdfReference {
    return this.add({
      kind: "stream",
      dictionary: dictionary({ ...entries, Filter: name("FlateDecode") }),
      raw: zlibCompress(bytes),
    });
  }
  /** The bytes of the file. */
  finish({ root, info, id, encryption }: Trailer): Uint8Array {
    const output = new ByteList(MAX_FILE),
      text = (value: string) => output.append(textBytes(value)),
      offsets: string[] = [];
    text(HEADER);
    this.objects.forEach((object, index) => {
      const number = index + 1;
      offsets.push(String(output.length).padStart(OFFSET_DIGITS, "0"));
      text(`${number} 0 obj\n`);
      writeObject(
        output,
        object,
        (bytes) => encryption?.security.decrypt(number, 0, bytes, "streams") ?? bytes,
      );
      text("\nendobj\n");
    });
    const start = output.length,
      count = this.objects.length + 1;
    text(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (const offset of offsets) text(`${offset} 00000 n \n`);
    text("trailer\n");
    const trailer = dictionary({
      Size: integer(count),
      ...{ Root: root, Info: info },
      ID: array([string(id), string(id)]),
      Encrypt: encryption?.entries,
    });
    writeObject(output, trailer, (bytes) => bytes);
    text(`\nstartxref\n${start}\n%%EOF\n`);
    return output.result().slice();
  }
}
