import { WORD_BYTES } from "../abi/scalars";
import { installCollectionCoding } from "../foundation/archives/collection-coding";
import { installFoundationCoding } from "../foundation/archives/foundation-coding";
import type { CodingHost } from "../foundation/archives/object-coding";
import type { ServiceHost } from "../services/host";
import { installValueCoding } from "../services/value-coding";
import { installValueDescriptions } from "../services/value-descriptions";
import { installValueEquality } from "../services/value-equality";
import { isKind, type ObjcCore } from "./core";
import type { FoundationFrameworks } from "./foundation-frameworks";
import { returned } from "./guest-raise";
import { typeSize } from "./invocation/encoding";
import { pointerResult } from "./runtime-types";
import { structureSender } from "./structure-send";

const RANGE_WORDS = 2;

/** Equality, descriptions and NSCoding of the value classes. */
export function installValueClasses(
  core: ObjcCore,
  { foundation }: FoundationFrameworks,
  service: ServiceHost,
): void {
  const { memory, registry, guest, late } = core;
  const host: CodingHost = {
    ...service,
    send: async (...message) => returned(await service.send(...message)),
    structure: structureSender(core),
    values: foundation,
    selector: registry.selector,
    selectorName: memory.cString,
    async attributes(text, index) {
      const range = memory.zero(RANGE_WORDS * WORD_BYTES);
      try {
        const value = pointerResult(
          await service.send(text, "attributesAtIndex:effectiveRange:", [index, range]),
        );
        return { value, end: memory.read(range) + memory.read(range + WORD_BYTES) };
      } finally {
        guest.heap.free(range);
      }
    },
    async boxed(value) {
      const encoding = memory.cString(pointerResult(await service.send(value, "objCType")));
      const size = typeSize(encoding),
        buffer = memory.zero(Math.max(size, WORD_BYTES));
      try {
        await service.send(value, "getValue:", [buffer]);
        return { encoding, bytes: memory.bytes(buffer, size).slice() };
      } finally {
        guest.heap.free(buffer);
      }
    },
    async box(self, bytes, encoding) {
      const buffer = memory.zero(Math.max(bytes.length, WORD_BYTES)),
        type = guest.heap.string(encoding);
      try {
        memory.writeBytes(buffer, bytes);
        return pointerResult(await service.send(self, "initWithBytes:objCType:", [buffer, type]));
      } finally {
        guest.heap.free(buffer);
        guest.heap.free(type);
      }
    },
  };
  const colors = {
    rgba: (color: number) => late.input().colors.rgba(color),
    isGray: (color: number) => late.input().colors.gray.has(color),
    patternImage: (color: number) => late.input().colors.patterns.get(color) ?? 0,
  };
  installValueEquality({ ...host, isKind: (object, name) => isKind(core, object, name) }, colors);
  installValueDescriptions({ ...host, described: foundation.described }, colors);
  installFoundationCoding(host);
  installCollectionCoding(host);
  installValueCoding(host, {
    rgba: colors.rgba,
    png: (image) => late.input().images.encode(image, "image/png"),
    segments: (path) => core.ownership.coreGraphics?.pathSegments(path) ?? [],
  });
}
