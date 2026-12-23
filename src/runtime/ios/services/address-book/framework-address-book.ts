import { doubleFromBigInt, WORD_BYTES } from "../../abi/scalars";
import type { FrameworkExports, FrameworkHost } from "../../frameworks/framework";
import { blockServices } from "../../objc/block-services";
import { isKind, standardHost } from "../../objc/core";
import { pointerResult } from "../../objc/runtime-types";
import { DataField } from "../../foundation/data";
import { AddressBookProperties, AddressBookSymbols, PersonKinds } from "./constants";
import type { AddressBookHost } from "./host";
import { installContactScreens } from "./contact-screens";
import { addressBook } from "./index";

const MILLISECONDS_PER_SECOND = 1000;

function addressBookHost({ core, service, foundation }: FrameworkHost): AddressBookHost {
  const { memory, messenger, ownership, strings } = core;
  const { input, files, foundation: objects } = foundation;
  return {
    ...standardHost(core),
    ...blockServices(core),
    later: (task) => service.later(task),
    send: async (pointer, selector, args) =>
      pointerResult(await messenger.send(pointer, selector, args)),
    array: (values) => ownership.retain(input.array([...values])),
    items: input.items,
    data: (bytes) => core.data.archivedData(bytes),
    dataBytes: (data) =>
      memory.bytes(memory.read(data + DataField.Bytes), memory.read(data + DataField.Length)),
    dictionary: (entries) => objects.property(entries),
    texts: async (dictionary) => {
      const isText = (pointer: number): boolean => isKind(core, pointer, "NSString");
      const entries = objects.archiveEntries(dictionary);
      return new Map(
        entries
          .filter((entry) => entry.every(isText))
          .map(([key, value]) => [strings.text(key), strings.text(value)]),
      );
    },
    date: (seconds) => objects.property(new Date(seconds * MILLISECONDS_PER_SECOND)),
    seconds: async (date) => {
      const seconds = await messenger.send(date, "timeIntervalSince1970");
      return typeof seconds === "bigint" ? doubleFromBigInt(seconds) : 0;
    },
    error: (code, domain) => files.error(code, domain),
    isKind: (pointer, name) => isKind(core, pointer, name),
  };
}

/** AddressBook and AddressBookUI's functions with access to the contacts denied. */
export function install(framework: FrameworkHost): FrameworkExports {
  const { core, foundation } = framework;
  const slots = new Map<string, number>();
  const slot = (symbol: string, value: () => number): number => {
    const known = slots.get(symbol);
    if (known !== undefined) return known;
    const address = core.memory.zero(WORD_BYTES);
    core.memory.write(address, value());
    slots.set(symbol, address);
    return address;
  };
  const { functions, records, multi } = addressBook(addressBookHost(framework));
  installContactScreens(framework, records, multi);
  return {
    functions,
    strings: new Map(Object.entries(AddressBookSymbols)),
    data: (symbol) => {
      const property = AddressBookProperties[symbol],
        kind = PersonKinds[symbol];
      if (property !== undefined) return slot(symbol, () => property);
      if (kind === undefined) return undefined;
      return slot(symbol, () => core.ownership.retain(foundation.foundation.number(kind)));
    },
  };
}
