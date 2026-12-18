import { fitWithin, orient } from "../../../formats/image/raster";
import type { Raster } from "../../../formats/image/types";
import { quartzTypeId } from "../../../ios/abi/type-ids";
import type { Imports } from "../context-calls";
import { QuartzTable } from "../quartz-table";
import type { ImageIoPlatform } from "./host";
import { sourceHint, thumbnailOptions, type ThumbnailOptions } from "./options";
import { ImageSourceState, ImageStatus, SOURCE_TYPES } from "./source";

const Argument = { First: 0, Second: 1, Third: 2 } as const;
const NO_ORIENTATION = 1;

function thumbnail(
  raster: Raster,
  orientation: number | undefined,
  options: ThumbnailOptions,
): Raster | undefined {
  if (!options.fromImage) return undefined;
  const reduced = options.maxPixelSize ? fitWithin(raster, options.maxPixelSize) : raster;
  return options.transform ? orient(reduced, orientation ?? NO_ORIENTATION) : reduced;
}

/** CGImageSource: images read from data, files and providers, whole or arriving in pieces. */
export function sourceImports(platform: ImageIoPlatform): {
  imports: Imports;
  sources: QuartzTable<ImageSourceState>;
} {
  const { host } = platform;
  const sources = new QuartzTable<ImageSourceState>(platform.memory);
  const create = (options: number, bytes?: Uint8Array): number =>
    sources.add(new ImageSourceState(sourceHint(host, options), bytes));
  const fromPath = async (path: string | null, options: number): Promise<number> => {
    const bytes = path ? await platform.readFile(path) : undefined;
    return bytes ? create(options, bytes) : 0;
  };
  const update = (source: number, bytes: Uint8Array | undefined, final: number): void => {
    if (bytes) sources.get(source)?.update(bytes, Boolean(final & 1));
  };
  const imports: Imports = {
    _CGImageSourceGetTypeID: () => quartzTypeId("CGImageSource"),
    _CGImageSourceCopyTypeIdentifiers: () => host.create([...SOURCE_TYPES]),
    _CGImageSourceCreateWithData: (a) => {
      const bytes = host.dataBytes(a(Argument.First));
      return bytes ? create(a(Argument.Second), bytes) : 0;
    },
    _CGImageSourceCreateWithDataProvider: (a) => {
      const bytes = platform.providerBytes(a(Argument.First));
      return bytes ? create(a(Argument.Second), bytes.slice()) : 0;
    },
    _CGImageSourceCreateWithURL: async (a) =>
      fromPath(
        a(Argument.First) ? await platform.urlPath(a(Argument.First)) : null,
        a(Argument.Second),
      ),
    _CGImageSourceCreateIncremental: (a) => create(a(Argument.First)),
    _CGImageSourceUpdateData: (a) =>
      update(a(Argument.First), host.dataBytes(a(Argument.Second)), a(Argument.Third)),
    _CGImageSourceUpdateDataProvider: (a) =>
      update(
        a(Argument.First),
        platform.providerBytes(a(Argument.Second))?.slice(),
        a(Argument.Third),
      ),
    _CGImageSourceGetType: (a) => {
      const type = sources.get(a(Argument.First))?.type;
      return type ? host.constant(type) : 0;
    },
    _CGImageSourceGetCount: (a) => sources.get(a(Argument.First))?.count ?? 0,
    _CGImageSourceGetStatus: (a) =>
      sources.get(a(Argument.First))?.status ?? ImageStatus.UnknownType,
    _CGImageSourceGetStatusAtIndex: (a) =>
      sources.get(a(Argument.First))?.statusAtIndex(a(Argument.Second)) ?? ImageStatus.UnknownType,
    _CGImageSourceCopyProperties: (a) => {
      const properties = sources.get(a(Argument.First))?.containerProperties;
      return properties ? host.create(properties) : 0;
    },
    _CGImageSourceCopyPropertiesAtIndex: (a) => {
      const properties = sources.get(a(Argument.First))?.propertiesAt(a(Argument.Second));
      return properties ? host.create(properties) : 0;
    },
    _CGImageSourceCreateImageAtIndex: async (a) => {
      const raster = await sources
        .get(a(Argument.First))
        ?.raster(a(Argument.Second), platform.decode);
      return raster ? platform.createImage(raster) : 0;
    },
    _CGImageSourceCreateThumbnailAtIndex: async (a) => {
      const source = sources.get(a(Argument.First));
      const raster = await source?.raster(a(Argument.Second), platform.decode);
      const result =
        raster && thumbnail(raster, source?.orientation, thumbnailOptions(host, a(Argument.Third)));
      return result ? platform.createImage(result) : 0;
    },
    _CGImageSourceRemoveCacheAtIndex: () => undefined,
  };
  return { imports, sources };
}
