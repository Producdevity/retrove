import { WORD_BYTES } from "../../abi/scalars";
import { structureMethod } from "../../uikit/host";
import type { AvHost } from "../host";

export const POINT_WORDS = 2;

/** Methods that place something in the picture of a camera: with no picture, that is nowhere. */
export function installEmptyAreas(
  host: Pick<AvHost, "structure" | "write">,
  className: string,
  selectors: readonly (readonly [selector: string, words: number])[],
): void {
  for (const [selector, words] of selectors)
    host.structure(
      className,
      false,
      selector,
      structureMethod((_self, _args, destination) => {
        for (let word = 0; word < words; word++) host.write(destination + word * WORD_BYTES, 0);
      }),
    );
}
