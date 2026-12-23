import {fileImports} from '../../src/runtime/ios/libc/files/index.ts';
import {memoryStorage} from '../memory-storage.mjs';

/** Fixture options that give the app a file system kept in memory. */
export const withFiles = (cpu, heap) => {
  const errno = heap.zero(4), ipa = {bundlePath: 'Payload/Test.app', info: {CFBundleIdentifier: 'com.test.fixture'}, has: () => false, entries: new Map()};
  const files = fileImports(cpu, ipa, heap, () => errno, () => {}, memoryStorage());
  return {sys: {funcs: {...files, ___error: () => errno}, setMetadata: files.setMetadata, protection: async () => undefined}};
};
