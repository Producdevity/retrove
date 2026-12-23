import { expect, test } from "vite-plus/test";
import { createCPU } from "../../cpu/cpu";
import { Heap, read32, readString, write32 } from "../../memory/guest-memory";
import { networkImports } from "./network";
import { sockaddrBytes } from "./network-addresses";
import { networkNameImports } from "./network-names";

const WORD = 4;
const LOOPBACK = 0x0100007f;
const OUTSIDE = 0x08080808;
const SOCKADDR = 16;
const TEXT = 64;
const Flag = { NumericHost: 2, NameRequired: 4, NumericService: 8 } as const;
const Eai = { Family: 5, NoName: 8, Overflow: 14 } as const;

async function setup() {
  const cpu = await createCPU(),
    heap = new Heap(cpu),
    hostError = heap.zero(WORD),
    written: string[] = [];
  const table = {
    get: () => undefined,
    setNonblocking: () => undefined,
    exists: () => false,
    install: () => -1,
    close: async () => undefined,
  };
  const errno = heap.zero(WORD);
  const funcs = {
    ...networkImports(
      cpu,
      heap,
      () => errno,
      table,
      (code) => write32(cpu, hostError, code),
    ),
    ...networkNameImports(cpu, heap, {
      hostError,
      writeBytes: async (_, bytes) => {
        written.push(new TextDecoder().decode(bytes));
        return bytes.length;
      },
    }),
  };
  const call = async (name: string, ...args: number[]): Promise<number> =>
    Number(await funcs[name]?.((index) => args[index] ?? 0));
  const word = (address: number) => read32(cpu, address);
  const text = (address: number) => readString(cpu, address);
  const address = (ip: number, port: number): number => {
    const at = heap.zero(SOCKADDR);
    cpu.write(at, sockaddrBytes(ip, port));
    return at;
  };
  return { cpu, heap, call, word, text, address, written, hostError: () => read32(cpu, hostError) };
}

test("getnameinfo names loopback and known services and writes the rest as numbers", async () => {
  const x = await setup(),
    host = x.heap.zero(TEXT),
    service = x.heap.zero(TEXT);
  const info = async (ip: number, port: number, flags: number) => {
    const status = await x.call(
      "_getnameinfo",
      x.address(ip, port),
      SOCKADDR,
      host,
      TEXT,
      service,
      TEXT,
      flags,
    );
    return [status, x.text(host), x.text(service)];
  };
  expect(await info(LOOPBACK, 80, 0)).toEqual([0, "localhost", "http"]);
  expect(await info(LOOPBACK, 443, Flag.NumericHost | Flag.NumericService)).toEqual([
    0,
    "127.0.0.1",
    "443",
  ]);
  expect(await info(OUTSIDE, 40000, 0)).toEqual([0, "8.8.8.8", "40000"]);
  expect((await info(OUTSIDE, 80, Flag.NameRequired))[0]).toBe(Eai.NoName);
  const loopback = x.address(LOOPBACK, 80);
  expect(await x.call("_getnameinfo", loopback, SOCKADDR, host, 4, 0, 0, 0)).toBe(Eai.Overflow);
  expect(await x.call("_getnameinfo", x.heap.zero(SOCKADDR), SOCKADDR, host, TEXT, 0, 0, 0)).toBe(
    Eai.Family,
  );
});

test("host lookups by address and name share a hostent and set h_errno", async () => {
  const x = await setup(),
    ip = x.heap.zero(WORD);
  write32(x.cpu, ip, LOOPBACK);
  const host = await x.call("_gethostbyaddr", ip, WORD, 2);
  expect(x.text(x.word(host))).toBe("localhost");
  expect(x.word(x.word(x.word(host + 16)))).toBe(LOOPBACK);
  write32(x.cpu, ip, OUTSIDE);
  expect(await x.call("_gethostbyaddr", ip, WORD, 2)).toBe(0);
  expect(x.hostError()).toBe(1);
  await x.call("_herror", x.heap.string("lookup"));
  expect(x.written).toEqual(["lookup: Unknown host\n"]);
  expect(await x.call("_gethostbyname2", x.heap.string("localhost"), 2)).toBe(host);
  expect(x.hostError()).toBe(0);
  expect(await x.call("_gethostbyname2", x.heap.string("localhost"), 30)).toBe(0);
  expect(x.text(await x.call("_hstrerror", -1))).toBe("Resolver internal error");
});

test("the protocol and service databases answer with network-order ports", async () => {
  const x = await setup();
  const tcp = await x.call("_getprotobyname", x.heap.string("TCP"));
  expect([x.text(x.word(tcp)), x.word(tcp + 8)]).toEqual(["tcp", 6]);
  expect(x.text(x.word(x.word(tcp + 4)))).toBe("TCP");
  expect(x.text(x.word(await x.call("_getprotobynumber", 17)))).toBe("udp");
  expect(await x.call("_getprotobyname", x.heap.string("none"))).toBe(0);
  const web = await x.call("_getservbyname", x.heap.string("www"), x.heap.string("tcp"));
  expect([x.text(x.word(web)), x.word(web + 8), x.text(x.word(web + 12))]).toEqual([
    "http",
    80 << 8,
    "tcp",
  ]);
  const secure = await x.call("_getservbyport", 0xbb01, x.heap.string("tcp"));
  expect([x.text(x.word(secure)), x.word(x.word(secure + 4))]).toEqual(["https", 0]);
  expect(await x.call("_getservbyport", 1, 0)).toBe(0);
});
