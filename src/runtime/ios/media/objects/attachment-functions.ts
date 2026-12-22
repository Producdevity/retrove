import type { CoreFoundationFunction } from "../../foundation/core-foundation/types";
import { Argument } from "../../foundation/core-foundation/types";
import { allocatorDenied } from "../../foundation/core-foundation/allocator";
import type { Attachments } from "./attachments";
import type { MediaHost } from "./media-host";

/** The CMAttachment functions, which work on any object that bears attachments. */
export function attachmentFunctions(
  host: MediaHost,
  attachments: Attachments,
): Record<string, CoreFoundationFunction> {
  return {
    _CMSetAttachment: (a) =>
      attachments.set(a(0), a(Argument.Second), a(Argument.Third), a(Argument.Fourth)),
    _CMGetAttachment: (a) => {
      const found = attachments.get(a(0), a(Argument.Second));
      if (found && a(Argument.Third)) host.write(a(Argument.Third), found.mode);
      return found?.value ?? 0;
    },
    _CMRemoveAttachment: (a) => attachments.remove(a(0), a(Argument.Second)),
    _CMRemoveAllAttachments: (a) => attachments.clear(a(0)),
    _CMSetAttachments: async (a) => {
      for (const [key, value] of host.pairs(a(Argument.Second)))
        await attachments.set(a(0), key, value, a(Argument.Third));
    },
    _CMCopyDictionaryOfAttachments: (a) =>
      allocatorDenied(host, a(0))
        ? 0
        : attachments.dictionary(a(Argument.Second), a(Argument.Third)),
    _CMPropagateAttachments: (a) => attachments.propagate(a(0), a(Argument.Second)),
  };
}
