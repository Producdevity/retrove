import { read32, readString, write32, type GuestMemory } from "../../../memory/guest-memory";
import { WORD_BYTES } from "../../abi/scalars";
import { Argument } from "../../objc/host";
import { Errno, type ErrnoAddress } from "../bsd-errno";
import type { GuestHeap } from "../guest-imports";
import type { SystemImport } from "./types";

const MOBILE_ID = 501;
const NO_PASSWORD = "*";
const SHELL = "/bin/sh";

/** The accounts of iOS an app meets: its own, and the superuser that owns system files. */
interface Account {
  readonly name: string;
  readonly id: number;
  readonly fullName: string;
  readonly home: string;
}
const ACCOUNTS: readonly Account[] = [
  { name: "root", id: 0, fullName: "System Administrator", home: "/var/root" },
  { name: "mobile", id: MOBILE_ID, fullName: "Mobile User", home: "/var/mobile" },
];
interface Group {
  readonly name: string;
  readonly id: number;
  readonly members: readonly string[];
}
const GROUPS: readonly Group[] = [
  { name: "wheel", id: 0, members: ["root"] },
  { name: "mobile", id: MOBILE_ID, members: [] },
];

/** A structure's words; text and lists are placed behind it and replaced by their addresses. */
type Field = number | string | readonly string[];
const encoder = new TextEncoder();

const accountFields = ({ name, id, fullName, home }: Account): readonly Field[] => [
  name,
  NO_PASSWORD,
  id,
  id,
  0,
  "",
  fullName,
  home,
  SHELL,
  0,
];
const groupFields = ({ name, id, members }: Group): readonly Field[] => [
  name,
  NO_PASSWORD,
  id,
  members,
];

/** Lays out what the fields point to at `base`: pointer lists first, so that they stay aligned. */
function layOut(fields: readonly Field[], base: number) {
  const lists = fields.filter((field) => typeof field === "object");
  const listWords = lists.reduce((sum, list) => sum + list.length + 1, 0);
  const words = new Uint32Array(listWords),
    text: number[] = [];
  const place = (value: string): number => {
    const at = base + words.byteLength + text.length;
    text.push(...encoder.encode(`${value}\0`));
    return at;
  };
  let nextList = 0;
  const values = fields.map((field) => {
    if (typeof field === "number") return field;
    if (typeof field === "string") return place(field);
    const at = nextList;
    field.forEach((member, index) => {
      words[at + index] = place(member);
    });
    nextList += field.length + 1;
    return base + at * WORD_BYTES;
  });
  const extra = new Uint8Array(words.byteLength + text.length);
  extra.set(new Uint8Array(words.buffer));
  extra.set(text, words.byteLength);
  return { values: Uint32Array.from(values), extra };
}

class Database<Entry extends { readonly name: string; readonly id: number }> {
  #shared = 0;
  constructor(
    private readonly cpu: GuestMemory,
    private readonly heap: GuestHeap,
    private readonly entries: readonly Entry[],
    private readonly fields: (entry: Entry) => readonly Field[],
  ) {}
  byId(id: number): Entry | undefined {
    return this.entries.find((entry) => entry.id === id);
  }
  byName(name: number): Entry | undefined {
    const text = readString(this.cpu, name);
    return this.entries.find((entry) => entry.name === text);
  }
  /** The library's own record, which the next lookup replaces. */
  shared(entry: Entry | undefined): number {
    if (!entry) return 0;
    const fields = this.fields(entry),
      header = fields.length * WORD_BYTES;
    if (this.#shared) this.heap.free(this.#shared);
    this.#shared = this.heap.zero(header + layOut(fields, 0).extra.length);
    if (this.#shared) this.#store(fields, this.#shared, this.#shared + header);
    return this.#shared;
  }
  /** The reentrant forms: (key, record, buffer, size, result). */
  store(entry: Entry | undefined, a: (index: number) => number): number {
    const result = a(Argument.Fifth);
    write32(this.cpu, result, 0);
    if (!entry) return 0;
    const fields = this.fields(entry),
      buffer = a(Argument.Third),
      start = Math.ceil(buffer / WORD_BYTES) * WORD_BYTES;
    if (start - buffer + layOut(fields, start).extra.length > a(Argument.Fourth))
      return Errno.OutOfRange;
    this.#store(fields, a(1), start);
    write32(this.cpu, result, a(1));
    return 0;
  }
  #store(fields: readonly Field[], record: number, buffer: number): void {
    const { values, extra } = layOut(fields, buffer);
    this.cpu.write(record, new Uint8Array(values.buffer));
    this.cpu.write(buffer, extra);
  }
}

/** Looks up a name for an id; with the second argument zero, an unknown id answers as its number. */
function nameLookup(heap: GuestHeap, find: (id: number) => string | undefined): SystemImport {
  const texts = new Map<string, number>();
  return (a) => {
    const name = find(a(0)) ?? (a(1) ? undefined : String(a(0) >>> 0));
    if (name === undefined) return 0;
    let text = texts.get(name);
    if (text === undefined) texts.set(name, (text = heap.string(name)));
    return text;
  };
}

/** The user and group databases, holding the account iOS apps run as and the superuser. */
export function accountImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  errno: ErrnoAddress,
): Record<string, SystemImport> {
  const users = new Database(cpu, heap, ACCOUNTS, accountFields),
    groups = new Database(cpu, heap, GROUPS, groupFields);
  return {
    _getpwuid: (a) => users.shared(users.byId(a(0))),
    _getpwnam: (a) => users.shared(users.byName(a(0))),
    _getpwuid_r: (a) => users.store(users.byId(a(0)), a),
    _getpwnam_r: (a) => users.store(users.byName(a(0)), a),
    _getgrgid: (a) => groups.shared(groups.byId(a(0))),
    _getgrnam: (a) => groups.shared(groups.byName(a(0))),
    _getgrgid_r: (a) => groups.store(groups.byId(a(0)), a),
    _getgrnam_r: (a) => groups.store(groups.byName(a(0)), a),
    _user_from_uid: nameLookup(heap, (id) => users.byId(id)?.name),
    _group_from_gid: nameLookup(heap, (id) => groups.byId(id)?.name),
    _getgroups: (a) => {
      const size = a(0) | 0;
      if (size < 0) {
        write32(cpu, errno(), Errno.Invalid);
        return -1;
      }
      if (size) write32(cpu, a(1), MOBILE_ID);
      return 1;
    },
    _getgrouplist: (a) => {
      const count = a(Argument.Fourth),
        user = readString(cpu, a(0));
      const ids = [
        a(1),
        ...GROUPS.filter(({ id, members }) => id !== a(1) && members.includes(user)).map(
          ({ id }) => id,
        ),
      ];
      const room = read32(cpu, count) | 0,
        stored = ids.slice(0, Math.max(0, room));
      stored.forEach((id, index) => write32(cpu, a(Argument.Third) + index * WORD_BYTES, id));
      write32(cpu, count, stored.length);
      return room > 0 && ids.length > room ? -1 : 0;
    },
  };
}
