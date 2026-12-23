import type { GuestArguments } from "../objc/host";
import type { ServiceHost } from "./host";

const Save = { Image: 0, Target: 1, Selector: 2, Context: 3 } as const;
export const ERROR_DOMAIN = "ALAssetsLibraryErrorDomain";
/** ALAssetsLibraryAccessUserDeniedError. */
export const ACCESS_DENIED = -3311;
interface AlbumHost extends Pick<ServiceHost, "later" | "send" | "error" | "retain"> {
  release(object: number): unknown;
  selectorName(pointer: number): string;
}

/** The photo album, reported to apps as access the user denied. */
export function photoAlbumFunctions(host: AlbumHost) {
  /** Reports the denial to the completion selector, which takes the item, an error and a context. */
  const deny = (a: GuestArguments): void => {
    const item = a(Save.Image),
      target = a(Save.Target),
      context = a(Save.Context);
    if (!target || !a(Save.Selector)) return;
    const selector = host.selectorName(a(Save.Selector));
    for (const object of [item, target]) host.retain(object);
    host.later(async () => {
      try {
        await host.send(target, selector, [item, host.error(ACCESS_DENIED, ERROR_DOMAIN), context]);
      } finally {
        for (const object of [item, target]) await host.release(object);
      }
    });
  };
  return {
    _UIImageWriteToSavedPhotosAlbum: deny,
    _UISaveVideoAtPathToSavedPhotosAlbum: deny,
    _UIVideoAtPathIsCompatibleWithSavedPhotosAlbum: (): number => 0,
  };
}
