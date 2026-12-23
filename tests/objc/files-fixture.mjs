import {fixture} from './fixture.mjs';
import {guestValues} from './guest-values.mjs';
import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../memory-storage.mjs';

/** A runtime fixture whose files live in memory. */
export async function withFiles(t, call, options = {}) {
  const x = await fixture(t, call, undefined, (cpu, heap) => {
    const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: () => false, entries: new Map()};
    return {...options, sys: {protection: async () => undefined, setMetadata: async () => 0, funcs: {...fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage()), ___error: () => errno}}};
  });
  const values = guestValues(x), out = x.heap.zero(4);
  const bytesOf = value => {const at = x.heap.zero(value.length + 1);x.cpu.write(at, new TextEncoder().encode(value));return at;};
  return {
    ...x, ...values, out, bytesOf,
    symbol: name => x.read(x.objc.resolveData(name)),
    data: value => x.send(x.cls('NSData'), 'dataWithBytes:length:', bytesOf(value), value.length),
    /** The bytes of an NSData as text. */
    dataText: async data => new TextDecoder().decode(x.cpu.read(await x.send(data, 'bytes'), await x.send(data, 'length'))),
    fileURL: async (path, directory = 0) => x.send(x.cls('NSURL'), 'fileURLWithPath:isDirectory:', await values.str(path), directory),
  };
}
