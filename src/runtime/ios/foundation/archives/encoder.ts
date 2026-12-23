import { archivedClasses } from "./class-names";
import { ARCHIVE_VERSION, ArchiveReference, type ArchiveFields } from "./graph";

const MAX_DEPTH = 128;
export interface EncoderHost {
  classes(pointer: number): string[];
  scalar(pointer: number): string | number | boolean | bigint | undefined;
  encode(pointer: number, name: string, fields: ArchiveFields): Promise<void>;
  /** The delegate's substitute for an object about to be encoded; 0 encodes nil. */
  replace?(pointer: number): Promise<number>;
  /** Runs after an object has been encoded. */
  encoded?(pointer: number): Promise<void>;
  /** The name archived in place of a class name, from the coder's and the class's mappings. */
  mapped?(name: string): string | undefined;
}
export class ArchiveEncoder {
  readonly top: ArchiveFields = {};
  private readonly objects: unknown[] = ["$null"];
  private readonly references = new Map<number, ArchiveReference>();
  private readonly replacements = new Map<number, number>();
  private readonly descriptors = new Map<string, ArchiveReference>();
  private readonly conditional: { fields: ArchiveFields; key: string; pointer: number }[] = [];
  private depth = 0;
  private failed = false;
  constructor(private readonly host: EncoderHost) {}
  async encode(pointer: number): Promise<ArchiveReference> {
    if (this.failed) throw Error("Keyed archive encoding has failed");
    if (!pointer) return new ArchiveReference(0);
    if (++this.depth > MAX_DEPTH) {
      this.depth--;
      throw Error("Keyed archive nesting limit exceeded");
    }
    try {
      const target = await this.substitute(pointer);
      if (!target) return new ArchiveReference(0);
      const reference = this.references.get(target) ?? (await this.insert(target));
      await this.host.encoded?.(target);
      return reference;
    } catch (error) {
      this.failed = true;
      throw error;
    } finally {
      this.depth--;
    }
  }
  private async substitute(pointer: number): Promise<number> {
    const known = this.replacements.get(pointer);
    if (known !== undefined) return known;
    const replacement = this.host.replace ? await this.host.replace(pointer) : pointer;
    this.replacements.set(pointer, replacement);
    return replacement;
  }
  private async insert(pointer: number) {
    const reference = new ArchiveReference(this.objects.length);
    this.references.set(pointer, reference);
    const scalar = this.host.scalar(pointer);
    if (scalar !== undefined) {
      this.objects.push(scalar);
      return reference;
    }
    const fields: ArchiveFields = {};
    this.objects.push(fields);
    const classes = this.host.classes(pointer),
      name = classes[0];
    if (!name) throw Error("Missing archived class");
    await this.host.encode(pointer, name, fields);
    let descriptor = this.descriptors.get(name);
    if (!descriptor) {
      descriptor = new ArchiveReference(this.objects.length);
      const mapped = this.host.mapped?.(name);
      const archived = archivedClasses(classes);
      this.objects.push(
        mapped !== undefined && mapped !== name
          ? { $classname: mapped }
          : { $classname: archived[0], $classes: archived },
      );
      this.descriptors.set(name, descriptor);
    }
    fields.$class = descriptor;
    return reference;
  }
  encodeConditional(fields: ArchiveFields, key: string, pointer: number) {
    this.conditional.push({ fields, key, pointer });
  }
  finish(): unknown {
    if (this.failed) throw Error("Keyed archive encoding has failed");
    for (const { fields, key, pointer } of this.conditional)
      fields[key] =
        this.references.get(this.replacements.get(pointer) ?? pointer) ?? new ArchiveReference(0);
    return {
      $archiver: "NSKeyedArchiver",
      $version: ARCHIVE_VERSION,
      $objects: this.objects,
      $top: this.top,
    };
  }
}
