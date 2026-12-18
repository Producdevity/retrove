import { GlkClass, TextureLoaderSymbol } from "../constants";
import type { GlkHost } from "../host";
import type { TextureLoadError } from "./errors";

const DICTIONARY_BUILDER = "dictionaryWithObjects:forKeys:";

/** The NSError for a failed load, retained so it outlives the autorelease pool of the call that made it. */
export async function errorObject(host: GlkHost, failure: TextureLoadError): Promise<number> {
  const keys: string[] = [TextureLoaderSymbol.ErrorKey],
    values = [host.string(failure.message)];
  if (failure.glError) {
    keys.push(TextureLoaderSymbol.GLErrorKey);
    values.push(
      await host.object(host.classNamed("NSNumber"), "numberWithInt:", [failure.glError]),
    );
  }
  const info = await host.object(host.classNamed(GlkClass.Dictionary), DICTIONARY_BUILDER, [
    host.array(values),
    host.array(keys.map((key) => host.string(key))),
  ]);
  const error = await host.object(host.classNamed("NSError"), "errorWithDomain:code:userInfo:", [
    host.string(TextureLoaderSymbol.ErrorDomain),
    failure.code,
    info,
  ]);
  host.retain(error);
  return error;
}
