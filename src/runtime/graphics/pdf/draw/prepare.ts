import { fieldsOf, type Fields, type PdfObject, type PdfStream } from "../file/objects";
import type { Operation } from "./content";
import type { Scene } from "./scene";

const MAX_DEPTH = 20;
const PATTERN_OPERATORS: ReadonlySet<string> = new Set(["scn", "SCN"]);

/** Decodes the pictures a content uses before it is drawn, since drawing cannot wait for them. */
export async function prepare(
  scene: Scene,
  list: readonly Operation[],
  resources: Fields,
): Promise<void> {
  const seen = new Set<object>();
  const visit = async (stream: PdfStream | undefined, outer: Fields, depth: number) => {
    if (!stream || seen.has(stream) || depth > MAX_DEPTH) return;
    seen.add(stream);
    const fields = fieldsOf(scene.document, stream);
    if (fields?.name("Subtype") === "Image") await scene.loadImage(stream, outer);
    else if (!fields?.name("ShadingType"))
      await walk(scene.streamOperations(stream), fields?.fields("Resources") ?? outer, depth + 1);
  };
  const font = async (entry: Fields | undefined, outer: Fields, depth: number) => {
    if (entry?.name("Subtype") !== "Type3" || seen.has(entry.dictionary)) return;
    seen.add(entry.dictionary);
    const own = entry.fields("Resources") ?? outer,
      procedures = entry.fields("CharProcs");
    for (const name of procedures?.dictionary.entries.keys() ?? [])
      await visit(procedures?.stream(name), own, depth + 1);
  };
  const walk = async (operations: readonly Operation[], own: Fields, depth: number) => {
    for (const { operator, operands } of operations) {
      const last = operands.at(-1),
        name = last?.kind === "name" ? last.value : "";
      if (operator === "Do") await visit(own.fields("XObject")?.stream(name), own, depth);
      else if (PATTERN_OPERATORS.has(operator) && name)
        await visit(own.fields("Pattern")?.stream(name), own, depth);
      else if (operator === "gs")
        await visit(softMaskGroup(own.fields("ExtGState")?.fields(name)), own, depth);
      else if (operator === "EI" && last?.kind === "stream") await scene.loadImage(last, own);
      else if (operator === "Tf")
        await font(own.fields("Font")?.fields(fontKey(operands)), own, depth);
    }
  };
  await walk(list, resources, 0);
}
export const softMaskGroup = (state: Fields | undefined): PdfStream | undefined =>
  state?.fields("SMask")?.stream("G");
/** The font resource `Tf` names. */
export const fontKey = ([name]: readonly PdfObject[]): string =>
  name?.kind === "name" ? name.value : "";
