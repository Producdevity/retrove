import { describe, expect, test } from "vite-plus/test";
import { read32, readString, write32 } from "../../memory/guest-memory";
import { fixture, words } from "./posix-fixture";

const WORD = 4;
const MOBILE = 501;
const RECORD = 40;
const BUFFER = 256;
const Errno = { Invalid: 22, Range: 34 } as const;
const Passwd = { Name: 0, User: 2, Group: 3, FullName: 6, Home: 7, Shell: 8 } as const;
const Group = { Name: 0, Identifier: 2, Members: 3 } as const;

describe("accounts", () => {
  test("getpwuid and getpwnam describe the user apps run as", async () => {
    const x = await fixture();
    const user = await x.call("_getpwuid", await x.call("_getuid"));
    const word = (field: number) => read32(x.cpu, user + field * WORD);
    const text = (field: number) => readString(x.cpu, word(field));
    expect([word(Passwd.User), word(Passwd.Group)]).toEqual([MOBILE, MOBILE]);
    expect(
      [Passwd.Name, Passwd.FullName, Passwd.Home, Passwd.Shell].map((field) => text(field)),
    ).toEqual(["mobile", "Mobile User", "/var/mobile", "/bin/sh"]);
    const root = await x.call("_getpwnam", x.text("root"));
    expect(read32(x.cpu, root + Passwd.User * WORD)).toBe(0);
    expect(await x.call("_getpwuid", 12345)).toBe(0);
    expect(await x.call("_getpwnam", x.text("nobody-here"))).toBe(0);
  });

  test("the reentrant forms store in the caller's buffer or report ERANGE", async () => {
    const x = await fixture(),
      record = x.heap.zero(RECORD),
      buffer = x.heap.zero(BUFFER),
      result = x.heap.zero(WORD);
    expect(await x.call("_getpwuid_r", MOBILE, record, buffer + 1, BUFFER - 1, result)).toBe(0);
    expect(read32(x.cpu, result)).toBe(record);
    const home = read32(x.cpu, record + Passwd.Home * WORD);
    expect(home > buffer && home < buffer + BUFFER).toBe(true);
    expect(readString(x.cpu, home)).toBe("/var/mobile");
    expect(await x.call("_getpwnam_r", x.text("mobile"), record, buffer, 8, result)).toBe(
      Errno.Range,
    );
    expect(read32(x.cpu, result)).toBe(0);
    expect(await x.call("_getgrgid_r", 0, record, buffer, BUFFER, result)).toBe(0);
    const members = read32(x.cpu, record + Group.Members * WORD);
    expect(readString(x.cpu, read32(x.cpu, record + Group.Name * WORD))).toBe("wheel");
    expect(readString(x.cpu, read32(x.cpu, members))).toBe("root");
    expect(read32(x.cpu, members + WORD)).toBe(0);
    write32(x.cpu, result, record);
    expect(await x.call("_getgrnam_r", x.text("none"), record, buffer, BUFFER, result)).toBe(0);
    expect(read32(x.cpu, result)).toBe(0);
  });

  test("groups and names resolve both ways", async () => {
    const x = await fixture(),
      list = x.heap.zero(WORD * 2),
      count = x.heap.zero(WORD);
    const group = await x.call("_getgrnam", x.text("mobile"));
    expect(read32(x.cpu, group + Group.Identifier * WORD)).toBe(MOBILE);
    expect(await x.call("_getgrgid", MOBILE)).toBe(group);
    expect(readString(x.cpu, await x.call("_user_from_uid", MOBILE, 0))).toBe("mobile");
    expect(readString(x.cpu, await x.call("_group_from_gid", 77, 0))).toBe("77");
    expect(await x.call("_group_from_gid", 77, 1)).toBe(0);
    expect(await x.call("_getgroups", 0, 0)).toBe(1);
    expect(await x.call("_getgroups", 1, list)).toBe(1);
    expect(read32(x.cpu, list)).toBe(MOBILE);
    expect(await x.call("_getgroups", -1, list)).toBe(-1);
    expect(x.error()).toBe(Errno.Invalid);
    write32(x.cpu, count, 1);
    expect(await x.call("_getgrouplist", x.text("root"), 20, list, count)).toBe(-1);
    write32(x.cpu, count, 2);
    expect(await x.call("_getgrouplist", x.text("root"), 20, list, count)).toBe(0);
    expect([read32(x.cpu, list), read32(x.cpu, list + WORD)]).toEqual([20, 0]);
  });
});

describe("ecvt, fcvt and gcvt", () => {
  test.each([
    ["_ecvt", 3.14159, 3, "314", 1, 0],
    ["_ecvt", -0.00125, 4, "1250", -2, 1],
    ["_ecvt", 9.996, 3, "100", 2, 0],
    ["_ecvt", 1e23, 17, "99999999999999992", 23, 0],
    ["_ecvt", 0, 3, "000", 1, 0],
    ["_ecvt", Infinity, 3, "inf", 0, 0],
    ["_fcvt", 3.14159, 3, "3142", 1, 0],
    ["_fcvt", 1234.5, 2, "123450", 4, 0],
    ["_fcvt", 0.25, 1, "2", 0, 0],
    ["_fcvt", 0.0001, 2, "", -2, 0],
    ["_fcvt", 1250, -2, "120000", 4, 0],
  ])("%s(%d, %d)", async (name, value, digits, expected, point, sign) => {
    const x = await fixture(),
      at = x.heap.zero(WORD),
      negative = x.heap.zero(WORD);
    const text = await x.call(name, ...words(value), digits, at, negative);
    expect(readString(x.cpu, text)).toBe(expected);
    expect([read32(x.cpu, at) | 0, read32(x.cpu, negative)]).toEqual([point, sign]);
  });

  test.each([
    [0.1, 6, "0.1"],
    [-1234.5678, 6, "-1234.57"],
    [1200, 6, "1200"],
    [1e10, 6, "1.e+10"],
    [1.5e-7, 6, "1.5e-07"],
    [0.05, 3, "5.e-02"],
    [0, 4, "0"],
    [NaN, 5, "nan"],
  ])("_gcvt(%d, %d)", async (value, digits, expected) => {
    const x = await fixture(),
      buffer = x.heap.zero(BUFFER);
    expect(await x.call("_gcvt", ...words(value), digits, buffer)).toBe(buffer);
    expect(readString(x.cpu, buffer)).toBe(expected);
  });
});
