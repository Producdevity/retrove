import { describe, expect, test } from "vite-plus/test";
import { read32 } from "../../memory/guest-memory";
import { dataConsumerImports, type DataConsumerHost } from "./data-consumers";
import { dataSourceImports } from "./data-sources";
import type { ImageIoHost } from "./image-io/host";
import { quartzKit } from "./quartz-test-kit";

const PAYLOAD = Uint8Array.from({ length: 100 }, (_, index) => index + 1);

function sources() {
  const kit = quartzKit();
  const imports = dataSourceImports({
    ...kit.memory,
    read: (address, size) => kit.cpu.read(address, size),
    readWord: (address) => read32(kit.cpu, address),
    add: (provider) => kit.objects.add(provider),
    callGuest: kit.callGuest,
  });
  return { kit, imports };
}

describe("sequential data providers", () => {
  test("drain getBytes in chunks until it returns zero and call release later", async () => {
    const { kit, imports } = sources();
    let offset = 0;
    const log: string[] = [];
    const getBytes = kit.functionAddress(([, buffer = 0, count = 0]) => {
      const take = Math.min(count, 30, PAYLOAD.length - offset);
      kit.cpu.write(buffer, PAYLOAD.subarray(offset, offset + take));
      offset += take;
      return take;
    });
    const rewind = kit.functionAddress(() => {
      offset = 0;
      log.push("rewind");
    });
    const release = kit.functionAddress(([info]) => {
      log.push(`release:${info}`);
    });
    const callbacks = kit.words(0, getBytes, 0, rewind, release);
    offset = 50;
    const provider = Number(
      await imports._CGDataProviderCreateSequential?.(kit.args(7, callbacks)),
    );
    expect(provider).not.toBe(0);
    expect(Array.from(kit.objects.providerBytes(provider) ?? [])).toEqual(Array.from(PAYLOAD));
    expect(log).toEqual(["rewind"]);
    await kit.objects.release(provider);
    expect(log).toEqual(["rewind", "release:7"]);
  });

  test("a missing getBytes callback gives NULL", async () => {
    const { kit, imports } = sources();
    const callbacks = kit.words(0, 0, 0, 0, 0);
    expect(await imports._CGDataProviderCreateSequential?.(kit.args(0, callbacks))).toBe(0);
    expect(await imports._CGDataProviderCreateSequential?.(kit.args(0, 0))).toBe(0);
  });
});

describe("direct data providers", () => {
  test("read through getBytePointer then release the pointer", async () => {
    const { kit, imports } = sources();
    const address = kit.words(0x04030201, 0x08070605);
    const log: string[] = [];
    const getPointer = kit.functionAddress(() => address);
    const releasePointer = kit.functionAddress(([, pointer]) => {
      log.push(`pointer:${pointer === address}`);
    });
    const callbacks = kit.words(0, getPointer, releasePointer, 0, 0);
    const provider = Number(
      await imports._CGDataProviderCreateDirect?.(kit.args(0, 8, 0, callbacks)),
    );
    expect(Array.from(kit.objects.providerBytes(provider) ?? [])).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(log).toEqual(["pointer:true"]);
  });

  test("fall back to getBytesAtPosition with a 64-bit position", async () => {
    const { kit, imports } = sources();
    const positions: number[] = [];
    const getAt = kit.functionAddress(([, buffer = 0, low = 0, high = 0, count = 0]) => {
      positions.push(low + high * 2 ** 32);
      kit.cpu.write(buffer, PAYLOAD.subarray(low, low + count));
      return count;
    });
    const callbacks = kit.words(0, 0, 0, getAt, 0);
    const provider = Number(
      await imports._CGDataProviderCreateDirect?.(kit.args(0, PAYLOAD.length, 0, callbacks)),
    );
    expect(Array.from(kit.objects.providerBytes(provider) ?? [])).toEqual(Array.from(PAYLOAD));
    expect(positions).toEqual([0]);
  });

  test("a short read fails creation", async () => {
    const { kit, imports } = sources();
    const getAt = kit.functionAddress(() => 0);
    const callbacks = kit.words(0, 0, 0, getAt, 0);
    expect(await imports._CGDataProviderCreateDirect?.(kit.args(0, 10, 0, callbacks))).toBe(0);
  });
});

function consumers(
  options: { files?: Map<string, Uint8Array>; data?: Map<number, number[]> } = {},
) {
  const kit = quartzKit();
  const data = options.data ?? new Map<number, number[]>();
  const files = options.files ?? new Map<string, Uint8Array>();
  const imageIo: ImageIoHost = {
    entries: () => [],
    value: () => undefined,
    dataBytes: (pointer) =>
      data.has(pointer) ? Uint8Array.from(data.get(pointer) ?? []) : undefined,
    appendData: (pointer, bytes) => {
      const list = data.get(pointer);
      if (!list) return false;
      list.push(...bytes);
      return true;
    },
    retain: () => undefined,
    release: () => undefined,
    create: () => 0,
    constant: () => 0,
    writeFile: (path, bytes) => {
      files.set(path, bytes.slice());
      return Promise.resolve(true);
    },
  };
  const host: DataConsumerHost = {
    ...kit.memory,
    imageIo,
    read: (address, size) => kit.cpu.read(address, size),
    write: (address, bytes) => kit.cpu.write(address, bytes),
    readWord: (address) => read32(kit.cpu, address),
    urlPath: (url) => Promise.resolve(url === 0x55 ? "/out/file.bin" : null),
    callGuest: kit.callGuest,
  };
  return { kit, ...dataConsumerImports(host), data, files };
}

describe("data consumers", () => {
  test("write into a mutable CFData", async () => {
    const { kit, imports, sink, data } = consumers({ data: new Map([[0x70, [9]]]) });
    const consumer = Number(await imports._CGDataConsumerCreateWithCFData?.(kit.args(0x70)));
    expect(consumer).not.toBe(0);
    expect(await sink.write(consumer, Uint8Array.of(1, 2, 3))).toBe(true);
    expect(data.get(0x70)).toEqual([9, 1, 2, 3]);
    expect(await imports._CGDataConsumerCreateWithCFData?.(kit.args(0x71))).toBe(0);
    expect(await imports._CGDataConsumerCreateWithCFData?.(kit.args(0))).toBe(0);
  });

  test("pass bytes to putBytes and call releaseConsumer once on the last release", async () => {
    const { kit, imports, sink } = consumers();
    const received: number[] = [];
    const log: string[] = [];
    const put = kit.functionAddress(([info, buffer = 0, count = 0]) => {
      received.push(...kit.cpu.read(buffer, count));
      log.push(`put:${info}`);
      return count;
    });
    const release = kit.functionAddress(([info]) => {
      log.push(`release:${info}`);
    });
    const callbacks = kit.words(put, release);
    const consumer = Number(await imports._CGDataConsumerCreate?.(kit.args(4, callbacks)));
    expect(consumer).not.toBe(0);
    expect(await sink.write(consumer, Uint8Array.of(5, 6, 7))).toBe(true);
    expect(received).toEqual([5, 6, 7]);
    await imports._CGDataConsumerRetain?.(kit.args(consumer));
    await imports._CGDataConsumerRelease?.(kit.args(consumer));
    expect(log).toEqual(["put:4"]);
    await imports._CGDataConsumerRelease?.(kit.args(consumer));
    expect(log).toEqual(["put:4", "release:4"]);
  });

  test("a short putBytes result fails the write", async () => {
    const { kit, imports, sink } = consumers();
    const put = kit.functionAddress(() => 1);
    const consumer = Number(await imports._CGDataConsumerCreate?.(kit.args(0, kit.words(put, 0))));
    expect(await sink.write(consumer, Uint8Array.of(1, 2, 3))).toBe(false);
  });

  test("a URL consumer writes the file when released", async () => {
    const { kit, imports, sink, files } = consumers();
    const consumer = Number(await imports._CGDataConsumerCreateWithURL?.(kit.args(0x55)));
    await sink.write(consumer, Uint8Array.of(1, 2));
    await sink.write(consumer, Uint8Array.of(3));
    expect(files.size).toBe(0);
    await imports._CGDataConsumerRelease?.(kit.args(consumer));
    expect(Array.from(files.get("/out/file.bin") ?? [])).toEqual([1, 2, 3]);
    expect(await imports._CGDataConsumerCreateWithURL?.(kit.args(0x56))).toBe(0);
  });

  test("a missing putBytes callback gives NULL", async () => {
    const { kit, imports } = consumers();
    expect(await imports._CGDataConsumerCreate?.(kit.args(0, kit.words(0, 0)))).toBe(0);
  });
});
