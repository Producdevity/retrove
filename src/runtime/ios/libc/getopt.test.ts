import { describe, expect, test } from "vite-plus/test";
import { read32, readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { getoptImports } from "./getopt-imports";

const encoder = new TextEncoder();

function setup() {
  const bytes = new Uint8Array(0x10000);
  const cpu: GuestMemory = {
    read: (address, size) => bytes.slice(address, address + size),
    write: (address, data) => bytes.set(data, address),
  };
  let top = 0x1000;
  const alloc = (size: number): number => {
    const at = top;
    top += (size + 3) & ~3;
    return at;
  };
  const string = (text: string): number => {
    const at = alloc(text.length + 1);
    cpu.write(at, encoder.encode(text + "\0"));
    return at;
  };
  const data = new Map<string, number>();
  for (const [name, value] of [
    ["_optarg", 0],
    ["_optind", 1],
    ["_opterr", 1],
    ["_optopt", 0],
    ["_optreset", 0],
    ["_suboptarg", 0],
  ] as const) {
    const at = alloc(4);
    write32(cpu, at, value);
    data.set(name, at);
  }
  const errors: string[] = [];
  const imports = getoptImports(
    cpu,
    data,
    () => "prog",
    async (_fd, chunk) => {
      errors.push(new TextDecoder().decode(chunk));
      return chunk.length;
    },
  );
  const argv = (...items: string[]): number => {
    const at = alloc((items.length + 1) * 4);
    items.forEach((item, index) => write32(cpu, at + index * 4, string(item)));
    return at;
  };
  const variable = (name: string): number => read32(cpu, data.get(name) ?? 0) | 0;
  const argument = (): string => {
    const at = variable("_optarg");
    return at ? readString(cpu, at) : "";
  };
  const order = (vector: number, count: number): string[] =>
    Array.from({ length: count }, (_, index) => readString(cpu, read32(cpu, vector + index * 4)));
  const call = async (name: string, ...args: number[]): Promise<number> => {
    const result = await imports[name]?.((index) => args[index] ?? 0);
    if (typeof result !== "number") throw new Error("expected a number");
    return result | 0;
  };
  return { cpu, string, alloc, argv, variable, argument, order, call, errors, data };
}

const letter = (text: string): number => text.charCodeAt(0);

describe("getopt", () => {
  test("clustered options, attached and detached arguments, and the first non-option stop", async () => {
    const t = setup();
    const vector = t.argv("prog", "-ab", "-cvalue", "-d", "next", "file", "-e");
    const optstring = t.string("abc:d:e");
    const seen: [number, string][] = [];
    for (;;) {
      const option = await t.call("_getopt", 7, vector, optstring);
      if (option === -1) break;
      seen.push([option, t.argument()]);
    }
    expect(seen).toEqual([
      [letter("a"), ""],
      [letter("b"), ""],
      [letter("c"), "value"],
      [letter("d"), "next"],
    ]);
    expect(t.variable("_optind")).toBe(5);
    expect(t.order(vector, 7).slice(5)).toEqual(["file", "-e"]);
  });

  test("unknown options and missing arguments report through stderr", async () => {
    const t = setup();
    const vector = t.argv("prog", "-x", "-c");
    const optstring = t.string("c:");
    expect(await t.call("_getopt", 3, vector, optstring)).toBe(letter("?"));
    expect(t.variable("_optopt")).toBe(letter("x"));
    expect(await t.call("_getopt", 3, vector, optstring)).toBe(letter("?"));
    expect(t.variable("_optopt")).toBe(letter("c"));
    expect(t.errors).toEqual([
      "prog: illegal option -- x\n",
      "prog: option requires an argument -- c\n",
    ]);
  });

  test("a leading colon silences errors and reports missing arguments as ':'", async () => {
    const t = setup();
    const vector = t.argv("prog", "-c");
    expect(await t.call("_getopt", 2, vector, t.string(":c:"))).toBe(letter(":"));
    expect(t.errors).toEqual([]);
  });

  test("double dash ends option parsing and optreset restarts", async () => {
    const t = setup();
    const vector = t.argv("prog", "-a", "--", "-b");
    const optstring = t.string("ab");
    expect(await t.call("_getopt", 4, vector, optstring)).toBe(letter("a"));
    expect(await t.call("_getopt", 4, vector, optstring)).toBe(-1);
    expect(t.variable("_optind")).toBe(3);
    write32(t.cpu, t.data.get("_optreset") ?? 0, 1);
    write32(t.cpu, t.data.get("_optind") ?? 0, 1);
    expect(await t.call("_getopt", 4, vector, optstring)).toBe(letter("a"));
  });
});

describe("getopt_long", () => {
  function longOptions(t: ReturnType<typeof setup>, flagAddress: number) {
    const entries: [string, number, number, number][] = [
      ["verbose", 0, 0, letter("v")],
      ["output", 1, 0, letter("o")],
      ["opt", 2, 0, letter("p")],
      ["flagged", 0, flagAddress, 7],
      ["version", 0, 0, 256],
    ];
    const table = t.alloc((entries.length + 1) * 16);
    entries.forEach(([name, has, flag, value], index) => {
      const at = table + index * 16;
      write32(t.cpu, at, t.string(name));
      write32(t.cpu, at + 4, has);
      write32(t.cpu, at + 8, flag);
      write32(t.cpu, at + 12, value);
    });
    return table;
  }

  test("permutes non-options to the end and handles = and detached arguments", async () => {
    const t = setup();
    const flag = t.alloc(4);
    const table = longOptions(t, flag);
    const vector = t.argv(
      "prog",
      "one",
      "--output=x",
      "two",
      "--output",
      "y",
      "-v",
      "--opt",
      "three",
    );
    const optstring = t.string("vo:");
    const index = t.alloc(4);
    const seen: [number, string][] = [];
    for (;;) {
      const option = await t.call("_getopt_long", 9, vector, optstring, table, index);
      if (option === -1) break;
      seen.push([option, t.argument()]);
    }
    expect(seen).toEqual([
      [letter("o"), "x"],
      [letter("o"), "y"],
      [letter("v"), ""],
      [letter("p"), ""],
    ]);
    expect(t.order(vector, 9).slice(6)).toEqual(["one", "two", "three"]);
    expect(t.variable("_optind")).toBe(6);
  });

  test("abbreviations, ambiguity, flag pointers and unknown options", async () => {
    const t = setup();
    const flag = t.alloc(4);
    const table = longOptions(t, flag);
    const optstring = t.string("");
    const run = async (...args: string[]) => {
      write32(t.cpu, t.data.get("_optreset") ?? 0, 1);
      write32(t.cpu, t.data.get("_optind") ?? 0, 1);
      return t.call("_getopt_long", args.length + 1, t.argv("prog", ...args), optstring, table, 0);
    };
    expect(await run("--verb")).toBe(letter("v"));
    expect(await run("--ver")).toBe(letter("?"));
    expect(await run("--flagged")).toBe(0);
    expect(read32(t.cpu, flag)).toBe(7);
    expect(await run("--nothing")).toBe(letter("?"));
    expect(await run("--verbose=1")).toBe(letter("?"));
    expect(await run("--output")).toBe(letter("?"));
    expect(t.errors).toEqual([
      "prog: ambiguous option -- ver\n",
      "prog: unknown option -- nothing\n",
      "prog: option doesn't take an argument -- verbose\n",
      "prog: option requires an argument -- output\n",
    ]);
  });

  test("getopt_long_only accepts single-dash long options", async () => {
    const t = setup();
    const table = longOptions(t, t.alloc(4));
    const vector = t.argv("prog", "-verbose", "-v");
    const optstring = t.string("v");
    expect(await t.call("_getopt_long_only", 3, vector, optstring, table, 0)).toBe(letter("v"));
    expect(await t.call("_getopt_long_only", 3, vector, optstring, table, 0)).toBe(letter("v"));
    expect(await t.call("_getopt_long_only", 3, vector, optstring, table, 0)).toBe(-1);
  });
});

describe("getsubopt", () => {
  test("splits comma lists into token index, value and suboptarg", async () => {
    const t = setup();
    const tokens = t.alloc(16);
    ["ro", "rw", "name"].forEach((token, index) =>
      write32(t.cpu, tokens + index * 4, t.string(token)),
    );
    const option = t.alloc(4);
    write32(t.cpu, option, t.string("rw, name=disk0,bogus"));
    const value = t.alloc(4);
    expect(await t.call("_getsubopt", option, tokens, value)).toBe(1);
    expect(read32(t.cpu, value)).toBe(0);
    expect(await t.call("_getsubopt", option, tokens, value)).toBe(2);
    expect(readString(t.cpu, read32(t.cpu, value))).toBe("disk0");
    expect(await t.call("_getsubopt", option, tokens, value)).toBe(-1);
    expect(readString(t.cpu, t.variable("_suboptarg"))).toBe("bogus");
    expect(await t.call("_getsubopt", option, tokens, value)).toBe(-1);
  });
});
