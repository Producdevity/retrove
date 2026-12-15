import type { FoundationHost, HostResult } from "../../objc/host";
interface ImageHost extends Pick<FoundationHost, "method" | "retain" | "release"> {
  imageClass(): number;
  send(self: number, selector: string, args: number[]): Promise<HostResult>;
}
export function installImageInitializers(host: ImageHost): void {
  for (const [initializer, factory] of [
    ["initWithContentsOfFile:", "imageWithContentsOfFile:"],
    ["initWithData:", "imageWithData:"],
    ["initWithData:scale:", "imageWithData:scale:"],
  ] as const)
    host.method("UIImage", false, initializer, async (self, args) => {
      const result = await host.send(host.imageClass(), factory, [args(0), args(1)]);
      if (typeof result !== "number") throw new Error("Invalid UIImage factory result.");
      const image = host.retain(result);
      await host.release(self);
      return image;
    });
}
