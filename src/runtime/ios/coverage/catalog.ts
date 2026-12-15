import { openIPA } from "../package/ipa";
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
let loading: Promise<Catalog> | undefined;
function catalog(): Promise<Catalog> {
  loading ??= Promise.all([json(referenceUrl), json(implementedUrl)])
    .then(([reference, surface]) => ({
      reference: parseReference(reference),
      surface: parseSurface(surface),
    }))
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
/** Reads the API an IPA's executable refers to, without running it. */
export async function ipaCompatibility(archive: Blob): Promise<Compatibility> {
  const [{ reference, surface }, ipa] = await Promise.all([catalog(), openIPA(archive)]);
  return compatibility(reference, surface, apiUsage(parseMachO(await ipa.readExecutable())));
}
