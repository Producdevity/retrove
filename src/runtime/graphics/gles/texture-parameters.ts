import { read32 } from "../../memory/guest-memory";
import { float, signed, words3 } from "./arguments";
import { Gles } from "./constants";
import type { GlesContext } from "./context";

const FIXED_ONE = 0x10000;
const CROP_RECTANGLE = 0x8b9d;
const Parameter = {
  MagFilter: 0x2800,
  MinFilter: 0x2801,
  WrapS: 0x2802,
  WrapT: 0x2803,
  GenerateMipmap: 0x8191,
} as const;
const ENUMERATED_PARAMETERS: ReadonlySet<number> = new Set(Object.values(Parameter));

/** glTexParameter{i,f,x}v and glTexParameterx, plus the fixed-point query. */
export function installTextureParameters(host: GlesContext): void {
  const reject = () => host.setError(Gles.InvalidEnum);
  host.bind("TexParameteriv", (a) => {
    const [target, name, pointer] = words3(a);
    if (name === CROP_RECTANGLE) return reject();
    host.gl().texParameteri(target, name, signed(read32(host.cpu, pointer)));
    return undefined;
  });
  host.bind("TexParameterfv", (a) => {
    const [target, name, pointer] = words3(a);
    if (name === CROP_RECTANGLE) return reject();
    host.gl().texParameterf(target, name, float(read32(host.cpu, pointer)));
    return undefined;
  });
  const fixed = (target: number, name: number, bits: number): void => {
    if (ENUMERATED_PARAMETERS.has(name)) host.gl().texParameteri(target, name, bits);
    else host.gl().texParameterf(target, name, signed(bits) / FIXED_ONE);
  };
  host.bind("TexParameterx", (a) => fixed(...words3(a)));
  host.bind("TexParameterxv", (a) => {
    const [target, name, pointer] = words3(a);
    if (name === CROP_RECTANGLE) return reject();
    fixed(target, name, read32(host.cpu, pointer));
    return undefined;
  });
}
