import { downloadOnly } from "../../../pwa/chunk-downloads";
import { keptFile } from "../../../pwa/kept-files";
import { isLibrarySymbol } from "../../cxx/library/names";
import { selectLibraries } from "../../cxx/library/select";
import { demandedFrameworks } from "../frameworks/catalog";
import { openIPA } from "../package/ipa";
import type { MachOImage } from "../macho/image";
import { readLinkTables } from "../macho/link-tables";
import { parseMachO } from "../macho/macho";
import { parseReference, parseSurface, type ApiReference, type ApiSurface } from "./api";
import { compatibility, type Compatibility } from "./compatibility";
import { apiCoverage } from "./coverage";
import type { ApiReport } from "./report";
import { apiUsage } from "./usage";
import implementedUrl from "./implemented-api.json?url";
import referenceUrl from "./ios-api.json?url";

interface Catalog {
  readonly reference: ApiReference;
  readonly surface: ApiSurface;
}
async function json(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load the API list (${response.status}).`);
  return response.json();
}
/** Kept on first use rather than installed with the app shell, since few visitors need it. */
function implemented(): Promise<ApiSurface> {
  return keptFile(implementedUrl, "the API list", async (contents) =>
    parseSurface(JSON.parse(new TextDecoder().decode(contents))),
  );
}
let loading: Promise<Catalog> | undefined;
function catalog(): Promise<Catalog> {
  loading ??= Promise.all([json(referenceUrl), implemented()])
    .then(([reference, surface]) => ({ reference: parseReference(reference), surface }))
    .catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
  return loading;
}

/** Retrove's coverage of the public iOS API. */
export async function iosCoverage(): Promise<ApiReport> {
  const { reference, surface } = await catalog();
  return apiCoverage(reference, surface);
}
async function executable(archive: Blob): Promise<MachOImage> {
  return parseMachO(await (await openIPA(archive)).readExecutable());
}
/** Reads the API an IPA's executable refers to, without running it. */
export async function ipaCompatibility(archive: Blob): Promise<Compatibility> {
  const [{ reference, surface }, image] = await Promise.all([catalog(), executable(archive)]);
  return compatibility(reference, surface, apiUsage(image));
}
/**
 * Downloads the guest libraries and frameworks an app will need, so that even its first start can be offline.
 * An update does this for every installed app, so it does not read whole executables into memory.
 */
export async function keepLibraries(archive: Blob): Promise<void> {
  const { entries, executablePath, stream } = await openIPA(archive);
  const size = entries.get(executablePath)?.size ?? 0,
    image = await readLinkTables(await stream(executablePath), size);
  await Promise.all(demandedFrameworks(image.imports).map(({ load }) => downloadOnly(load)));
  if (!image.imports.some(isLibrarySymbol)) return;
  const { symbols } = await implemented();
  await selectLibraries(image, (name) => symbols.has(name));
}
