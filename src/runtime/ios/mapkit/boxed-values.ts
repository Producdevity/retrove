import { WORD_BYTES } from "../abi/scalars";
import type { MapHost } from "./host";
import { doublesAt, doublesMethod, Words, WORDS_PER_DOUBLE } from "./values";

const VALUE = "NSValue";
/** Both structures are two doubles without a name. */
const ENCODING = "{?=dd}";

/** NSValue's boxes for CLLocationCoordinate2D and MKCoordinateSpan. */
export function installBoxedValues(host: MapHost): void {
  const { memory, guest } = host.core;
  let encoding = 0;
  for (const name of ["MKCoordinate", "MKCoordinateSpan"]) {
    host.method(VALUE, true, `valueWith${name}:`, async (self, args) => {
      encoding ||= guest.heap.string(ENCODING);
      const bytes = memory.zero(Words.Coordinate * WORD_BYTES);
      try {
        for (let word = 0; word < Words.Coordinate; word++)
          host.write(bytes + word * WORD_BYTES, args(word));
        return await host.send(self, "valueWithBytes:objCType:", [bytes, encoding]);
      } finally {
        guest.heap.free(bytes);
      }
    });
    doublesMethod(host, VALUE, `${name}Value`, async (self) => {
      const bytes = memory.zero(Words.Coordinate * WORD_BYTES);
      try {
        await host.send(self, "getValue:", [bytes]);
        return doublesAt(
          (word) => host.read(bytes + word * WORD_BYTES),
          0,
          Words.Coordinate / WORDS_PER_DOUBLE,
        );
      } finally {
        guest.heap.free(bytes);
      }
    });
  }
}
