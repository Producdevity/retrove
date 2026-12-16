import { Argument, type FoundationHost, type HostResult } from "../objc/host";
import { ImageType } from "./image/drawing-functions";

const CLASS = "UIPasteboard";
const PNG = "public.png";
/** The image representations an app may have stored, best first. */
const IMAGE_TYPES = [PNG, "public.jpeg", "com.compuserve.gif", "public.tiff"] as const;

interface PasteboardImageHost extends Pick<FoundationHost, "method" | "string"> {
  send(self: number, selector: string, args?: number[]): Promise<HostResult>;
  classNamed(name: string): number;
  encode(image: number, type: string): Promise<Uint8Array | undefined>;
  /** An autoreleased Foundation copy of a property list. */
  property(value: unknown): number;
}

/** UIPasteboard's image accessors, which keep images as PNG data. */
export function installPasteboardImages(host: PasteboardImageHost): void {
  host.method(CLASS, false, "image", async (self) => {
    for (const type of IMAGE_TYPES) {
      const data = await host.send(self, "dataForPasteboardType:", [host.string(type)]);
      if (typeof data === "number" && data)
        return host.send(host.classNamed("UIImage"), "imageWithData:", [data]);
    }
    return 0;
  });
  host.method(CLASS, false, "setImage:", async (self, args) => {
    const image = args(Argument.First);
    const bytes = image ? await host.encode(image, ImageType.PNG) : undefined;
    await host.send(self, "setItems:", [host.property(bytes ? [{ [PNG]: bytes }] : [])]);
  });
}
