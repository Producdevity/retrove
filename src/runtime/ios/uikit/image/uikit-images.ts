import { ImageCompositor } from "./image-compositor";
import { installImageMethods } from "./image-methods";
import { ImageStore } from "./image-store";
import { installImageViewMethods } from "./image-view-methods";
import { renderLayer } from "./layer-rendering";
import type { ImageDrawContext, ImagesHost } from "./image-types";

export type { ImagesHost, ImageViewData } from "./image-types";
export interface UIImages {
  render(window: number): Promise<void> | undefined;
  close(): void;
  removeView(view: number): void;
  size(pointer: number): [number, number];
  /** An autoreleased UIImage of the current image context, or nil outside one. */
  fromContext(): Promise<number>;
  encode(pointer: number, type: string, quality?: number): Promise<Uint8Array | undefined>;
  /** Draws a view with everything inside it into a CGContext. */
  renderInto(context: number, view: number): Promise<void>;
  drawImage(
    pointer: number,
    context: ImageDrawContext | undefined,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void;
}

/** UIImage and UIImageView, and the compositor that mirrors views as canvases. */
export function uiImages(host: ImagesHost): UIImages {
  const store = new ImageStore(host);
  installImageMethods(host, store);
  const animations = installImageViewMethods(host, store);
  const compositor = new ImageCompositor(host, store, animations);
  return {
    render: (window) => compositor.render(window),
    close: () => compositor.close(),
    removeView: (view) => compositor.removeView(view),
    size: (pointer) => store.size(pointer),
    fromContext: () => store.fromContext(),
    encode: (pointer, type, quality) => store.encode(pointer, type, quality),
    renderInto: (context, view) =>
      renderLayer(host, store, (at) => animations.frame(at), view, context),
    drawImage: (pointer, context, x, y, width, height) => {
      store.draw(store.images.get(pointer), context, x, y, width, height);
    },
  };
}
