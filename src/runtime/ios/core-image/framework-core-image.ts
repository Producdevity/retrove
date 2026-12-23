import { WORD_BYTES } from "../abi/scalars";
import type { FrameworkExports, FrameworkHost } from "../frameworks/framework";
import { FormatNumber } from "./image/formats";
import { installContexts } from "./objects/contexts";
import { installDetectors } from "./objects/detectors";
import { installFilters } from "./objects/filters";
import { coreImage } from "./objects/host";
import { installImages } from "./objects/images";
import { installBridges } from "./objects/uikit";
import { installSpriteFilters } from "./spritekit/sprite-filters";
import { installColors, installVectors } from "./objects/values";
import { CoreImageSymbols } from "./symbols";

/** Core Image, which computes its pixels here when a context or a UIImage needs them. */
export function install(framework: FrameworkHost): FrameworkExports {
  const ci = coreImage(framework),
    { memory } = framework.core;
  installVectors(ci);
  installColors(ci);
  installImages(ci);
  const filters = installFilters(ci);
  installContexts(ci);
  installDetectors(ci);
  installBridges(ci);
  const { bindings } = framework.core.late;
  bindings.spriteFilters = (parts) => installSpriteFilters(ci, filters, parts);
  // Either of the two frameworks can be here first.
  if (bindings.spriteKit) bindings.spriteFilters(bindings.spriteKit);
  const formats = new Map(
    Object.entries(FormatNumber).map(([name, format]) => {
      const slot = memory.zero(WORD_BYTES);
      memory.write(slot, format);
      return [`_${name}`, slot];
    }),
  );
  return { strings: CoreImageSymbols, data: (symbol) => formats.get(symbol) };
}
