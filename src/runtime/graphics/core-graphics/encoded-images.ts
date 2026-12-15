import { decodeCgBI, type DecodedImage } from "../../formats/cgbi";
import { createRaster } from "./bitmap-context";
import type { Imports } from "./context-calls";

const SIGNATURE_BYTES = 4;
/** Leading bytes of each format. */
const Signature = { Png: "137,80,78,71", Jpeg: "255,216,255" } as const;

/** The pixels of a PNG, Apple-optimized PNG or JPEG file; undefined when it is damaged. */
export async function decodeImageFile(bytes: Uint8Array): Promise<DecodedImage | undefined> {
  let bitmap: ImageBitmap | undefined;
  try {
    const optimized = decodeCgBI(bytes);
    if (optimized) return optimized;
    bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const { width, height } = bitmap;
    const context = createRaster(width, height);
    context.drawImage(bitmap, 0, 0);
    return { width, height, rgba: context.getImageData(0, 0, width, height).data };
  } catch {
    return undefined;
  } finally {
    bitmap?.close();
  }
}
interface EncodedImageHost {
  bytes(provider: number): Uint8Array | undefined;
  decode(bytes: Uint8Array): Promise<DecodedImage | undefined>;
  create(image: DecodedImage): number;
}
/** CGImages from the files a data provider holds. */
export function encodedImageImports(host: EncodedImageHost): Imports {
  const reader =
    (signature: string): Imports[string] =>
    async (args) => {
      const bytes = host.bytes(args(0));
      if (!bytes?.subarray(0, SIGNATURE_BYTES).join().startsWith(signature)) return 0;
      const image = await host.decode(bytes);
      return image ? host.create(image) : 0;
    };
  return {
    _CGImageCreateWithPNGDataProvider: reader(Signature.Png),
    _CGImageCreateWithJPEGDataProvider: reader(Signature.Jpeg),
  };
}
