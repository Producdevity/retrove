import type { GuestArguments } from "../objc/host";
import { kinds } from "./digests/contexts";

type Import = (args: GuestArguments) => number;
const SUCCESS = 1;
const CHUNK_BYTES = 65_536;
const Init = { Context: 0 } as const;
const Update = { Context: 0, Data: 1, Length: 2 } as const;
const Final = { Digest: 0, Context: 1 } as const;

interface Memory {
  read(pointer: number, bytes: number): Uint8Array;
  write(pointer: number, bytes: Uint8Array): void;
}

/** CC_<hash>_Init, _Update and _Final over the CommonDigest.h context structures. */
export function digestContextImports(memory: Memory): Record<string, Import> {
  const imports: Record<string, Import> = {};
  for (const kind of kinds) {
    imports[`_CC_${kind.name}_Init`] = (a) => {
      memory.write(a(Init.Context), kind.initial());
      return SUCCESS;
    };
    imports[`_CC_${kind.name}_Update`] = (a) => {
      const pointer = a(Update.Context),
        data = a(Update.Data),
        length = a(Update.Length);
      let context: Uint8Array = Uint8Array.from(memory.read(pointer, kind.contextBytes));
      for (let offset = 0; offset < length; offset += CHUNK_BYTES)
        context = kind.absorb(
          context,
          Uint8Array.from(memory.read(data + offset, Math.min(CHUNK_BYTES, length - offset))),
        );
      memory.write(pointer, context);
      return SUCCESS;
    };
    imports[`_CC_${kind.name}_Final`] = (a) => {
      const context = Uint8Array.from(memory.read(a(Final.Context), kind.contextBytes));
      memory.write(a(Final.Digest), kind.finalize(context));
      return SUCCESS;
    };
  }
  return imports;
}
