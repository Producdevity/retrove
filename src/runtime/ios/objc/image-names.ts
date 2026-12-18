import type { ClassRegistry } from "./class-registry";

const FRAMEWORKS = "/System/Library/Frameworks";
const RUNTIME_IMAGE = "/usr/lib/libobjc.A.dylib";
const RUNTIME_CLASSES = new Set(["NSObject", "Protocol", "Object"]);
/** The image each host class prefix lives in on a device; anything else counts as Foundation. */
const PREFIX_IMAGES: readonly (readonly [string, string])[] = [
  ["UI", `${FRAMEWORKS}/UIKit.framework/UIKit`],
  ["CA", `${FRAMEWORKS}/QuartzCore.framework/QuartzCore`],
  ["EAGL", `${FRAMEWORKS}/OpenGLES.framework/OpenGLES`],
  ["AV", `${FRAMEWORKS}/AVFoundation.framework/AVFoundation`],
  ["MP", `${FRAMEWORKS}/MediaPlayer.framework/MediaPlayer`],
  ["SK", `${FRAMEWORKS}/StoreKit.framework/StoreKit`],
  ["GK", `${FRAMEWORKS}/GameKit.framework/GameKit`],
];
const FOUNDATION_IMAGE = `${FRAMEWORKS}/Foundation.framework/Foundation`;
const hostImage = (name: string): string => {
  if (RUNTIME_CLASSES.has(name)) return RUNTIME_IMAGE;
  return PREFIX_IMAGES.find(([prefix]) => name.startsWith(prefix))?.[1] ?? FOUNDATION_IMAGE;
};
export interface ImageNames {
  /** The image a class was loaded from; null for classes created at run time. */
  readonly of: (cls: number) => string | null;
  readonly all: () => string[];
  readonly classNames: (image: string) => string[];
}
/** Image paths as a device reports them; `created` holds classes made with objc_allocateClassPair. */
export function imageNames(
  registry: ClassRegistry,
  created: ReadonlySet<number>,
  appImage: string,
): ImageNames {
  const classes = () => [...registry.classes.values()].filter((info) => !info.isMeta);
  const of: ImageNames["of"] = (cls) => {
    const info = registry.classes.get(cls);
    if (!info || created.has(info.owner)) return null;
    return registry.appClasses.has(info.owner) ? appImage : hostImage(info.name);
  };
  return {
    of,
    all: () => {
      const images = new Set([appImage, RUNTIME_IMAGE]);
      for (const info of classes()) images.add(of(info.pointer) ?? appImage);
      return [...images];
    },
    classNames: (image) =>
      classes()
        .filter((info) => of(info.pointer) === image && info.supported)
        .map((info) => info.name),
  };
}
