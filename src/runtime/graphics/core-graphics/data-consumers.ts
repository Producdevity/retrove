import { WORD_BYTES } from "../../ios/abi/scalars";
import type { Imports } from "./context-calls";
import { concatenated } from "./data-sources";
import type { ImageIoHost } from "./image-io/host";
import { QuartzTable, type TableMemory } from "./quartz-table";
import type { DataConsumerSink } from "./quartz-types";

/** Where a CGDataConsumer sends the bytes written to it. */
type Target =
  | {
      readonly kind: "callback";
      readonly info: number;
      readonly put: number;
      readonly release: number;
    }
  | { readonly kind: "data"; readonly pointer: number }
  | { readonly kind: "file"; readonly path: string; readonly chunks: Uint8Array[] };
export interface DataConsumerHost extends TableMemory {
  readonly imageIo: ImageIoHost | undefined;
  read(address: number, size: number): Uint8Array;
  write(address: number, bytes: Uint8Array): void;
  readWord(address: number): number;
  urlPath(url: number): Promise<string | null>;
  callGuest?: ((target: number, args: number[]) => Promise<number>) | undefined;
}
const Callbacks = { PutBytes: 0, Release: 1 } as const;
/** The largest write handed to the guest callback at once. */
const CHUNK = 0x10000;

/** CGDataConsumer over guest callbacks, a mutable CFData or a file URL. */
export function dataConsumerImports(host: DataConsumerHost) {
  const { imageIo } = host;
  const consumers = new QuartzTable<Target>(host, async (target) => {
    if (target.kind === "data") await imageIo?.release(target.pointer);
    else if (target.kind === "file")
      await imageIo?.writeFile(target.path, concatenated(target.chunks));
    else if (target.release) await host.callGuest?.(target.release, [target.info]);
  });
  const put = async (target: Target, bytes: Uint8Array): Promise<boolean> => {
    if (target.kind === "data") return imageIo?.appendData(target.pointer, bytes) ?? false;
    if (target.kind === "file") {
      target.chunks.push(bytes.slice());
      return true;
    }
    const address = host.allocate(Math.min(CHUNK, Math.max(1, bytes.length)));
    if (!address || !host.callGuest) return false;
    try {
      for (let offset = 0; offset < bytes.length; offset += CHUNK) {
        const part = bytes.subarray(offset, offset + CHUNK);
        host.write(address, part);
        const written =
          (await host.callGuest(target.put, [target.info, address, part.length])) >>> 0;
        if (written !== part.length) return false;
      }
      return true;
    } finally {
      host.free(address);
    }
  };
  const imports: Imports = {
    _CGDataConsumerCreate: (a) => {
      const callbacks = a(1);
      const putBytes = callbacks ? host.readWord(callbacks + Callbacks.PutBytes * WORD_BYTES) : 0;
      if (!putBytes) return 0;
      const release = host.readWord(callbacks + Callbacks.Release * WORD_BYTES);
      return consumers.add({ kind: "callback", info: a(0), put: putBytes, release });
    },
    _CGDataConsumerCreateWithCFData: (a) => {
      if (!a(0) || !imageIo?.dataBytes(a(0))) return 0;
      imageIo.retain(a(0));
      return consumers.add({ kind: "data", pointer: a(0) });
    },
    _CGDataConsumerCreateWithURL: async (a) => {
      const path = a(0) && imageIo ? await host.urlPath(a(0)) : null;
      return path ? consumers.add({ kind: "file", path, chunks: [] }) : 0;
    },
    _CGDataConsumerRetain: (a) => (a(0) ? consumers.retain(a(0)) : 0),
    _CGDataConsumerRelease: (a) => consumers.release(a(0)),
  };
  const sink: DataConsumerSink = {
    has: (pointer) => consumers.has(pointer),
    retain: (pointer) => consumers.retain(pointer),
    release: (pointer) => consumers.release(pointer),
    write: async (pointer, bytes) => {
      const target = consumers.get(pointer);
      return target ? put(target, bytes) : false;
    },
  };
  return { imports, consumers, sink };
}
