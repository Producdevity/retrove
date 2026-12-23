import type { ImageTypeId, Raster } from "../../../formats/image/types";
import { quartzTypeId } from "../../../ios/abi/type-ids";
import type { Imports } from "../context-calls";
import { QuartzTable } from "../quartz-table";
import { DestinationState, type DestinationTarget } from "./destination";
import { DESTINATION_TYPES } from "./encode";
import type { ImageIoPlatform } from "./host";
import { DestinationKey } from "./keys";
import type { ImageSourceState } from "./source";
import { record } from "./values";

const Argument = { First: 0, Second: 1, Third: 2, Fourth: 3 } as const;

function destinationType(text: unknown): ImageTypeId | undefined {
  return DESTINATION_TYPES.find((type) => type === text);
}

/** CGImageDestination: PNG and JPEG files written to data or to a file URL. */
export function destinationImports(
  platform: ImageIoPlatform,
  sources: QuartzTable<ImageSourceState>,
): { imports: Imports; destinations: QuartzTable<DestinationState> } {
  const { host } = platform;
  const destinations = new QuartzTable<DestinationState>(platform.memory, (destination) => {
    if (destination.target.kind === "data") return host.release(destination.target.pointer);
    if (destination.target.kind === "consumer")
      return platform.consumers?.release(destination.target.pointer);
    return undefined;
  });
  const readProperties = (pointer: number) => {
    const entries = host.entries(pointer);
    const color = entries.find(([key]) => key === DestinationKey.Background)?.[1];
    return {
      properties: record(
        entries
          .filter(([key]) => key !== DestinationKey.Background)
          .map(([key, value]) => [key, host.value(value)] as const),
      ),
      background: color ? platform.color(color) : undefined,
    };
  };
  const open = (typePointer: number, count: number, target: DestinationTarget): number => {
    const type = destinationType(typePointer ? host.value(typePointer) : undefined);
    if (!type || count < 1) return 0;
    if (target.kind === "data") host.retain(target.pointer);
    else if (target.kind === "consumer") platform.consumers?.retain(target.pointer);
    return destinations.add(new DestinationState(type, target, count));
  };
  const add = (pointer: number, raster: Raster | undefined, properties: number): void => {
    const destination = destinations.get(pointer);
    if (!destination || !raster) return;
    destination.add({ raster, ...readProperties(properties) });
  };
  const imports: Imports = {
    _CGImageDestinationGetTypeID: () => quartzTypeId("CGImageDestination"),
    _CGImageDestinationCopyTypeIdentifiers: () => host.create([...DESTINATION_TYPES]),
    _CGImageDestinationCreateWithData: (a) =>
      host.dataBytes(a(Argument.First))
        ? open(a(Argument.Second), a(Argument.Third), { kind: "data", pointer: a(Argument.First) })
        : 0,
    _CGImageDestinationCreateWithDataConsumer: (a) =>
      platform.consumers?.has(a(Argument.First))
        ? open(a(Argument.Second), a(Argument.Third), {
            kind: "consumer",
            pointer: a(Argument.First),
          })
        : 0,
    _CGImageDestinationCreateWithURL: async (a) => {
      const path = a(Argument.First) ? await platform.urlPath(a(Argument.First)) : null;
      return path ? open(a(Argument.Second), a(Argument.Third), { kind: "file", path }) : 0;
    },
    _CGImageDestinationSetProperties: (a) => {
      const destination = destinations.get(a(Argument.First));
      if (destination && !destination.finalized)
        destination.properties = readProperties(a(Argument.Second)).properties;
    },
    _CGImageDestinationAddImage: (a) =>
      add(a(Argument.First), platform.image(a(Argument.Second)), a(Argument.Third)),
    _CGImageDestinationAddImageFromSource: async (a) =>
      add(
        a(Argument.First),
        await sources.get(a(Argument.Second))?.raster(a(Argument.Third), platform.decode),
        a(Argument.Fourth),
      ),
    _CGImageDestinationFinalize: async (a) => {
      const destination = destinations.get(a(Argument.First));
      const bytes = destination?.finish();
      if (!destination || !bytes) return 0;
      const { target } = destination;
      if (target.kind === "data") return Number(host.appendData(target.pointer, bytes));
      if (target.kind === "consumer")
        return Number((await platform.consumers?.write(target.pointer, bytes)) ?? false);
      return Number(await host.writeFile(target.path, bytes));
    },
  };
  return { imports, destinations };
}
