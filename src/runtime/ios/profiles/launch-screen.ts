import { LEGACY_SCREEN, TALL_SCREEN, type ScreenSize } from "../uikit/screen";

/** The parts of an app package that decide how iOS launches it. */
export interface AppBundle {
  readonly info: Readonly<Record<string, unknown>>;
  readonly bundlePath: string;
  has(path: string): boolean;
}

const DEFAULT_IMAGE = "Default";
const TALL_SUFFIX = "-568h@2x.png";

function isTallEntry(entry: unknown): boolean {
  if (typeof entry !== "object" || entry === null || !("UILaunchImageSize" in entry)) return false;
  const size = entry.UILaunchImageSize;
  if (typeof size !== "string") return false;
  return size.replace(/[\s{}]/gu, "") === `${TALL_SCREEN.width},${TALL_SCREEN.height}`;
}

/** A 4-inch iPhone letterboxes apps that bring no launch screen of its height. */
export function launchScreen(bundle: AppBundle): ScreenSize {
  const { info, bundlePath } = bundle;
  const { UILaunchImageFile: file, UILaunchImages: images } = info;
  const names = [
    DEFAULT_IMAGE,
    ...(typeof file === "string" ? [file.replace(/\.png$/iu, "")] : []),
  ];
  const tall =
    typeof info["UILaunchStoryboardName"] === "string" ||
    (Array.isArray(images) && images.some(isTallEntry)) ||
    names.some((name) => bundle.has(`${bundlePath}/${name}${TALL_SUFFIX}`));
  return tall ? TALL_SCREEN : LEGACY_SCREEN;
}
