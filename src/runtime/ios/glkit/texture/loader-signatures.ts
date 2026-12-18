import { Argument } from "../../objc/host";
import { floatFromBits } from "../../abi/scalars";
import type { TextureRequest } from "./request";

/** A loader selector: how its leading arguments describe the texture and where its options are. */
export interface Signature {
  readonly selector: string;
  readonly request: (args: (index: number) => number) => TextureRequest;
  /** Index of the options argument. */
  readonly options: number;
}
export const SIGNATURES: readonly Signature[] = [
  {
    selector: "textureWithContentsOfFile:",
    request: (a) => ({ kind: "path", path: a(Argument.First) }),
    options: 1,
  },
  {
    selector: "textureWithContentsOfURL:",
    request: (a) => ({ kind: "url", url: a(Argument.First) }),
    options: 1,
  },
  {
    selector: "textureWithName:scaleFactor:bundle:",
    request: (a) => ({
      kind: "name",
      name: a(Argument.First),
      scale: floatFromBits(a(Argument.Second)),
      bundle: a(Argument.Third),
    }),
    options: Argument.Fourth,
  },
  {
    selector: "textureWithContentsOfData:",
    request: (a) => ({ kind: "data", data: a(Argument.First) }),
    options: 1,
  },
  {
    selector: "textureWithCGImage:",
    request: (a) => ({ kind: "cgImage", image: a(Argument.First) }),
    options: 1,
  },
  {
    selector: "cubeMapWithContentsOfFiles:",
    request: (a) => ({ kind: "cubePaths", paths: a(Argument.First) }),
    options: 1,
  },
  {
    selector: "cubeMapWithContentsOfFile:",
    request: (a) => ({ kind: "cubePath", path: a(Argument.First) }),
    options: 1,
  },
  {
    selector: "cubeMapWithContentsOfURL:",
    request: (a) => ({ kind: "cubeUrl", url: a(Argument.First) }),
    options: 1,
  },
];
