import type { MediaHost } from "../objects/media-host";
import type { PixelBuffer, Plane } from "./pixel-buffers";
import type { PlaneFormat } from "./pixel-formats";
import { planeEdges } from "./pixel-layout";
import type { Edges } from "./pixel-layout";

function fillPlane(
  host: MediaHost,
  plane: Plane,
  { blockBytes }: PlaneFormat,
  { left, right, top, bottom }: Edges,
): void {
  const { address, width, height, bytesPerRow } = plane,
    rowBytes = (left + width + right) * blockBytes;
  const extended = (y: number): Uint8Array => {
    const row = new Uint8Array(rowBytes),
      line = host.cpu.read(address + y * bytesPerRow, width * blockBytes);
    row.set(line, left * blockBytes);
    for (let x = 0; x < left; x++) row.set(line.subarray(0, blockBytes), x * blockBytes);
    for (let x = 0; x < right; x++)
      row.set(line.subarray((width - 1) * blockBytes), (left + width + x) * blockBytes);
    return row;
  };
  const place = (y: number, row: Uint8Array) =>
    host.cpu.write(address + y * bytesPerRow - left * blockBytes, row);
  for (let y = 0; y < height; y++) place(y, extended(y));
  const [first, last] = [extended(0), extended(height - 1)];
  for (let y = 1; y <= top; y++) place(-y, first);
  for (let y = 0; y < bottom; y++) place(height + y, last);
}

/** Repeats the outermost pixels into the padding; false for formats that group several pixels. */
export function fillExtendedPixels(host: MediaHost, buffer: PixelBuffer): boolean {
  const { format, planes, edges } = buffer;
  if (format.planes.some(({ blockWidth }) => blockWidth > 1)) return false;
  planes.forEach((plane, index) => {
    const layout = format.planes[index];
    if (layout) fillPlane(host, plane, layout, planeEdges(edges, layout));
  });
  return true;
}
