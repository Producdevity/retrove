import type { GuestArguments } from "../objc/host";
import type { ServiceHost } from "./host";

const Save = { Image: 0, Target: 1, Selector: 2, Context: 3 } as const;
const ERROR_DOMAIN = "ALAssetsLibraryErrorDomain";
/** ALAssetsLibraryAccessUserDeniedError. */
const ACCESS_DENIED = -3311;
interface AlbumHost extends Pick<ServiceHost, "later" | "send" | "error"> {
  selectorName(pointer: number): string;
}

/** The photo album, reported to apps as access the user denied. */
export function photoAlbumFunctions(host: AlbumHost) {
  return {
    _UIImageWriteToSavedPhotosAlbum: (a: GuestArguments): void => {
      const image = a(Save.Image),
        target = a(Save.Target),
        context = a(Save.Context);
      if (!target || !a(Save.Selector)) return;
      const selector = host.selectorName(a(Save.Selector));
      host.later(async () => {
        await host.send(target, selector, [
          image,
          host.error(ACCESS_DENIED, ERROR_DOMAIN),
          context,
        ]);
      });
    },
  };
}
