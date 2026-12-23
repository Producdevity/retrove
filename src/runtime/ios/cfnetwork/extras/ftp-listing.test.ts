import { describe, expect, it } from "vite-plus/test";
import { parseListing } from "./ftp-listing";

const NOW = Date.UTC(2012, 2, 10);
const parse = (text: string) => parseListing(new TextEncoder().encode(text), NOW);

describe("parseListing", () => {
  it("reads a Unix line with its permissions and year", () => {
    const line = "-rwxr-xr-x   1 root  wheel   1024 Jan  5  2010 my file.txt\r\n";
    expect(parse(`${line}next`)).toEqual({
      consumed: line.length,
      entry: {
        name: "my file.txt",
        type: 8,
        size: 1024,
        modified: new Date(Date.UTC(2010, 0, 5)),
        mode: 0o755,
        owner: "root",
        group: "wheel",
      },
    });
  });
  it("takes a time for the last twelve months", () => {
    expect(parse("drwxrwxrwt 2 a b 0 Mar  1 12:30 now\n").entry).toMatchObject({
      type: 4,
      mode: 0o1777,
      modified: new Date(Date.UTC(2012, 2, 1, 12, 30)),
    });
    expect(parse("-rw-r--r-- 1 a b 0 Dec 24 01:02 past\n").entry?.modified).toEqual(
      new Date(Date.UTC(2011, 11, 24, 1, 2)),
    );
  });
  it("splits a link from what it leads to", () => {
    expect(parse("lrwxrwxrwx 1 a b 3 Jan 1 2011 here -> there\n").entry).toMatchObject({
      type: 10,
      name: "here",
      link: "there",
    });
  });
  it("reads the lines of Windows servers", () => {
    expect(parse("04-27-00  09:09PM       <DIR>          licensed\n").entry).toEqual({
      name: "licensed",
      type: 4,
      size: 0,
      modified: new Date(Date.UTC(2000, 3, 27, 21, 9)),
    });
  });
  it("skips other lines and waits for the end of one", () => {
    expect(parse("total 12\n")).toEqual({ consumed: 9, entry: undefined });
    expect(parse("-rw-r--r-- 1 a")).toEqual({ consumed: 0, entry: undefined });
  });
});
