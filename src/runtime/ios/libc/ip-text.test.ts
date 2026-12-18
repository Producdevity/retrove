import { expect, test } from "vite-plus/test";
import { parseIpv4, parseIpv6 } from "./ip-text";

test("IPv4 text needs four plain decimal octets", () => {
  expect(parseIpv4("10.0.0.7")).toEqual([10, 0, 0, 7]);
  expect(parseIpv4("255.255.255.255")).toEqual([255, 255, 255, 255]);
  for (const bad of [
    "127.1",
    "1.2.3",
    "1.2.3.4.5",
    "256.0.0.1",
    "01.2.3.4",
    "0x7f.0.0.1",
    "",
    "a.b.c.d",
    "1.2.3.4 ",
  ])
    expect(parseIpv4(bad), bad).toBeNull();
});

test("IPv6 text expands :: and accepts an IPv4 tail", () => {
  expect(parseIpv6("::1")).toEqual([...new Array<number>(15).fill(0), 1]);
  expect(parseIpv6("::")).toEqual(new Array<number>(16).fill(0));
  expect(parseIpv6("2001:db8::ff00:42:8329")).toEqual([
    0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0xff, 0x00, 0, 0x42, 0x83, 0x29,
  ]);
  expect(parseIpv6("1:2:3:4:5:6:7:8")).toEqual([0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0, 8]);
  expect(parseIpv6("::ffff:192.168.1.2")).toEqual([
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 192, 168, 1, 2,
  ]);
  expect(parseIpv6("1:2:3:4:5:6:7::")).toEqual([0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0, 0]);
});

test("malformed IPv6 text is rejected", () => {
  for (const bad of [
    "",
    ":",
    ":::",
    "1::2::3",
    "1:2:3:4:5:6:7",
    "1:2:3:4:5:6:7:8:9",
    "1:2:3:4:5:6:7:8::",
    ":1:2:3:4:5:6:7",
    "12345::",
    "g::1",
    "1.2.3.4::",
    "::1.2.3",
    "1:2:3:4:5:6:1.2.3.4:5",
  ])
    expect(parseIpv6(bad), bad).toBeNull();
});
