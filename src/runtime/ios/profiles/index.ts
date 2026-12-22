import type { Diagnostic, IpaArchive } from "../package/ipa";
import { prepareBioShockConfig } from "./bioshock/bioshock-config";
import profile from "./bioshock.json";
import { patchExecutable } from "./patches";
import { installBioShockKernels } from "./bioshock/kernels";
import { installBioShockHooks } from "./bioshock/guest-hooks";
import { prepareBioShockAntialias } from "./bioshock/audio/antialias";
import { prepareBioShockDct64 } from "./bioshock/audio/dct64";
import { prepareBioShockDct36 } from "./bioshock/audio/dct36";
import { bioShockThreads } from "./bioshock/threads";
import type { ThreadRule } from "../../cpu/worker/placement";
interface PreparedApplication {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly install?: typeof installBioShockKernels;
  /** Guest-code fast paths every CPU method keeps. */
  readonly native?: typeof installBioShockHooks;
  /** Guest threads to run on execution workers when worker threads are on. */
  readonly threads?: readonly ThreadRule[];
}
const HEXADECIMAL = 16;
const HEX_BYTE_WIDTH = 2;
export async function prepareApplication(
  ipa: IpaArchive,
  original: Uint8Array<ArrayBuffer>,
  diagnostic: Diagnostic,
): Promise<PreparedApplication> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", original));
  const hash = [...digest]
    .map((byte) => byte.toString(HEXADECIMAL).padStart(HEX_BYTE_WIDTH, "0"))
    .join("");
  diagnostic("info", "executable", "Executable hashed", hash);
  if (hash !== profile.sha256) return { bytes: original };
  const bytes = patchExecutable(original, profile.groups);
  diagnostic("info", "profile", `Applied ${profile.name} compatibility profile`, {
    sha256: hash,
    groups: profile.groups.map((group) => group.name),
    patchWords: profile.groups.reduce((total, group) => total + group.words.length, 0),
  });
  await prepareBioShockConfig(ipa, diagnostic);
  return {
    bytes,
    native: installBioShockHooks,
    threads: bioShockThreads,
    install: (host) => {
      const installDct = prepareBioShockDct36(host.cpu);
      const installDct64 = prepareBioShockDct64(host.cpu);
      const installAntialias = prepareBioShockAntialias(host.cpu);
      installBioShockKernels(host);
      installDct(host);
      installDct64(host);
      installAntialias(host);
    },
  };
}
