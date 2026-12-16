import { decodeCgBI } from "./cgbi";

const PNG_MIME = "image/png";
/** An image file as the browser can show it: Apple's PNG variant is converted, others stay as is. */
export async function displayableImage(
  bytes: Uint8Array<ArrayBuffer>,
  type = PNG_MIME,
): Promise<Blob | null> {
  const decoded = type === PNG_MIME ? decodeCgBI(bytes) : null;
  if (!decoded) return new Blob([bytes], { type });
  const canvas = document.createElement("canvas");
  canvas.width = decoded.width;
  canvas.height = decoded.height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.putImageData(new ImageData(decoded.rgba, decoded.width, decoded.height), 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, PNG_MIME));
}
