import { TextureLoaderSymbol } from "../constants";
import type { GlkHost } from "../host";

/** The GLKTextureLoader options dictionary, all off by default. */
export interface LoadOptions {
  readonly generateMipmaps: boolean;
  readonly originBottomLeft: boolean;
  readonly applyPremultiplication: boolean;
  readonly grayscaleAsAlpha: boolean;
  readonly srgb: boolean;
}
export const NO_OPTIONS: LoadOptions = {
  generateMipmaps: false,
  originBottomLeft: false,
  applyPremultiplication: false,
  grayscaleAsAlpha: false,
  srgb: false,
};

/** Reads each option as the boolean of its NSNumber; a missing key is NO. */
export async function readOptions(host: GlkHost, dictionary: number): Promise<LoadOptions> {
  if (!dictionary) return NO_OPTIONS;
  const flag = async (key: string): Promise<boolean> => {
    const value = await host.object(dictionary, "objectForKey:", [host.string(key)]);
    return value ? host.boolean(value, "boolValue") : false;
  };
  return {
    generateMipmaps: await flag(TextureLoaderSymbol.GenerateMipmaps),
    originBottomLeft: await flag(TextureLoaderSymbol.OriginBottomLeft),
    applyPremultiplication: await flag(TextureLoaderSymbol.ApplyPremultiplication),
    grayscaleAsAlpha: await flag(TextureLoaderSymbol.GrayscaleAsAlpha),
    srgb: await flag(TextureLoaderSymbol.SRGB),
  };
}
