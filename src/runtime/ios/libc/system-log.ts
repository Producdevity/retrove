import type { ErrnoAddress } from "./bsd-errno";
import { read32, readString, type GuestMemory } from "../../memory/guest-memory";
import type { GuestArguments } from "../objc/host";
import { formatLogMessage } from "./format";
import type { GuestHeap, GuestImport } from "./guest-imports";
import { SystemLogClients, type LogMessage } from "./system-log-clients";
import { errorText } from "./system/errno-text";
import { variadicList, type VariadicWords } from "./variadic";

export type LogSink = (message: string) => void;

const Level = { Notice: 5, Debug: 7 } as const;
const LEVELS: readonly string[] = [
  "Emergency",
  "Alert",
  "Critical",
  "Error",
  "Warning",
  "Notice",
  "Info",
  "Debug",
];
const LEVEL_MASK = 7;
const ALL_LEVELS = 0xff;
const upTo = (level: number): number => (1 << (level + 1)) - 1;
const Log = { Client: 0, Message: 1, Level: 2, Format: 3, Arguments: 4 } as const;
const Syslog = { Priority: 0, Format: 1, Arguments: 2 } as const;
const Entry = { Object: 0, Key: 1, Value: 2 } as const;

interface LogServices {
  readonly programName: () => string;
  readonly log: LogSink;
}

/** syslog and the Apple System Log: messages that pass their filters reach the device's log. */
export function systemLogImports(
  cpu: GuestMemory,
  heap: GuestHeap,
  errno: ErrnoAddress,
  { programName, log }: LogServices,
): Record<string, GuestImport> {
  const clients = new SystemLogClients(heap);
  const optional = (pointer: number): string | undefined =>
    pointer ? readString(cpu, pointer) : undefined;
  const format = (template: number, words: VariadicWords): string =>
    formatLogMessage(cpu, template, words, errorText(read32(cpu, errno())));
  const write = (sender: string | undefined, level: number, text: string): void =>
    log(`${sender ?? programName()} <${LEVELS[level & LEVEL_MASK]}>: ${text}`);
  const send = (client: number, message: LogMessage | undefined, level: number, text: string) => {
    const { filter = upTo(Level.Notice), identity } = clients.client(client) ?? {};
    if (filter & (1 << level)) write(message?.get("Sender") ?? identity, level, text);
    return 0;
  };
  const record = (a: GuestArguments, words: VariadicWords): number => {
    const level = a(Log.Level) & LEVEL_MASK;
    const message = clients.message(a(Log.Message));
    return send(a(Log.Client), message, level, format(a(Log.Format), words));
  };
  return {
    ...syslogImports({ format, write, optional }, cpu),
    _asl_open: (a) => clients.open(optional(a(0)), upTo(Level.Notice)),
    _asl_close: (a) => clients.close(a(0)),
    _asl_set_filter: (a) => clients.setFilter(a(0), a(1) & ALL_LEVELS),
    _asl_new: () => clients.create(),
    _asl_free: (a) => clients.free(a(0)),
    _asl_set: (a) => {
      const message = clients.message(a(Entry.Object)),
        key = optional(a(Entry.Key));
      if (!message || key === undefined) return -1;
      message.set(key, optional(a(Entry.Value)) ?? "");
      return 0;
    },
    _asl_unset: (a) => {
      const message = clients.message(a(Entry.Object)),
        key = optional(a(Entry.Key));
      if (!message || key === undefined) return -1;
      message.delete(key);
      return 0;
    },
    _asl_get: (a) => clients.value(a(Entry.Object), optional(a(Entry.Key))),
    _asl_key: (a) => clients.key(a(Entry.Object), a(1)),
    _asl_log: (a) => record(a, (index) => a(Log.Arguments + index)),
    _asl_vlog: (a) => record(a, variadicList(cpu, a(Log.Arguments))),
    _asl_send: (a) => {
      const message = clients.message(a(Log.Message));
      if (!message) return -1;
      const level = Number.parseInt(message.get("Level") ?? String(Level.Debug), 10) & LEVEL_MASK;
      return send(a(Log.Client), message, level, message.get("Message") ?? "");
    },
  };
}

interface Writer {
  readonly format: (template: number, words: VariadicWords) => string;
  readonly write: (sender: string | undefined, level: number, text: string) => void;
  readonly optional: (pointer: number) => string | undefined;
}

function syslogImports(
  { format, write, optional }: Writer,
  cpu: GuestMemory,
): Record<string, GuestImport> {
  let identity: string | undefined,
    mask = ALL_LEVELS;
  const record = (priority: number, template: number, words: VariadicWords): void => {
    const level = priority & LEVEL_MASK;
    if (mask & (1 << level)) write(identity, level, format(template, words));
  };
  const direct: GuestImport = (a) =>
    record(a(Syslog.Priority), a(Syslog.Format), (index) => a(Syslog.Arguments + index));
  return {
    _syslog: direct,
    _syslog$DARWIN_EXTSN: direct,
    _vsyslog: (a) =>
      record(a(Syslog.Priority), a(Syslog.Format), variadicList(cpu, a(Syslog.Arguments))),
    _openlog: (a) => {
      identity = optional(a(0));
    },
    _closelog: () => {
      identity = undefined;
    },
    _setlogmask: (a) => {
      const previous = mask;
      if (a(0)) mask = a(0) & ALL_LEVELS;
      return previous;
    },
  };
}
