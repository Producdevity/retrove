import { displayableImage } from "../../formats/displayable-image";
import { identifierForTag, preferredTag, TagClass } from "../services/uniform-types";

const UNKNOWN_TYPE = "application/octet-stream";
const BINARY_CHUNK = 8192;
const REFERENCE =
  /(\bsrc\s*=\s*|\burl\(\s*|<link\b[^>]*?\bhref\s*=\s*)(["']?)([^"'()\s>]+)(?=["')\s>])/gi;

type FileReader = (path: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;

export function dataURL(bytes: Uint8Array, type: string): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += BINARY_CHUNK)
    binary += String.fromCharCode(...bytes.subarray(at, at + BINARY_CHUNK));
  return `data:${type.replace(/[^\w.+/-]/g, "")};base64,${btoa(binary)}`;
}
async function embeddedFile(path: string, read: FileReader): Promise<string | undefined> {
  const bytes = await read(path);
  if (!bytes) return undefined;
  const extension = path.slice(path.lastIndexOf(".") + 1);
  const type =
    preferredTag(identifierForTag(TagClass.FilenameExtension, extension), TagClass.MIMEType) ??
    UNKNOWN_TYPE;
  if (!type.startsWith("image/")) return dataURL(bytes, type);
  const image = await displayableImage(bytes, type);
  return image ? dataURL(new Uint8Array(await image.arrayBuffer()), image.type) : undefined;
}
/** Embeds the app files a page refers to, which its isolated frame cannot load. */
export async function embedFiles(html: string, base: string, read: FileReader): Promise<string> {
  const files = new Map<string, string>();
  for (const [, , , reference = ""] of html.matchAll(REFERENCE)) {
    if (files.has(reference) || !URL.canParse(reference, base)) continue;
    const url = new URL(reference, base);
    if (url.protocol !== "file:") continue;
    const embedded = await embeddedFile(decodeURIComponent(url.pathname), read);
    if (embedded) files.set(reference, embedded);
  }
  return html.replace(REFERENCE, (whole, prefix: string, quote: string, reference: string) => {
    const embedded = files.get(reference);
    return embedded ? prefix + quote + embedded : whole;
  });
}
