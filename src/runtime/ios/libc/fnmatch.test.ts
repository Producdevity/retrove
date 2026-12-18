import { describe, expect, test } from "vite-plus/test";
import { Fnmatch, fnmatchText } from "./fnmatch";

const matches = (pattern: string, text: string, flags = 0): boolean =>
  fnmatchText(pattern, text, flags) === 0;

describe("fnmatch", () => {
  test("wildcards, brackets and escapes", () => {
    expect(matches("*.txt", "notes.txt")).toBe(true);
    expect(matches("*.txt", "notes.txt.bak")).toBe(false);
    expect(matches("a?c", "abc")).toBe(true);
    expect(matches("a?c", "ac")).toBe(false);
    expect(matches("[a-c]x", "bx")).toBe(true);
    expect(matches("[!a-c]x", "bx")).toBe(false);
    expect(matches("[^a-c]x", "dx")).toBe(true);
    expect(matches("[]]", "]")).toBe(true);
    expect(matches("[!]]", "a")).toBe(true);
    expect(matches("[a-]", "-")).toBe(true);
    expect(matches("\\*", "*")).toBe(true);
    expect(matches("\\*", "a")).toBe(false);
    expect(matches("\\*", "\\xyz", Fnmatch.NoEscape)).toBe(true);
    expect(matches("a\\", "a\\")).toBe(true);
    expect(matches("[abc", "[abc")).toBe(true);
    expect(matches("[[:digit:]]*", "7up")).toBe(true);
    expect(matches("[[:alpha:]]", "7")).toBe(false);
    expect(matches("[![:space:]]", "x")).toBe(true);
  });

  test("a star spans slashes unless FNM_PATHNAME is set", () => {
    expect(matches("a*c", "a/b/c")).toBe(true);
    expect(matches("a*c", "a/b/c", Fnmatch.Pathname)).toBe(false);
    expect(matches("a/*/c", "a/b/c", Fnmatch.Pathname)).toBe(true);
    expect(matches("a?b", "a/b", Fnmatch.Pathname)).toBe(false);
    expect(matches("a[/]b", "a/b", Fnmatch.Pathname)).toBe(false);
    expect(matches("*", "a/b", Fnmatch.Pathname)).toBe(false);
  });

  test("leading periods and leading directories", () => {
    expect(matches("*", ".hidden")).toBe(true);
    expect(matches("*", ".hidden", Fnmatch.Period)).toBe(false);
    expect(matches(".*", ".hidden", Fnmatch.Period)).toBe(true);
    expect(matches("a/*", "a/.b", Fnmatch.Period | Fnmatch.Pathname)).toBe(false);
    expect(matches("a/*", "a/.b", Fnmatch.Period)).toBe(true);
    expect(matches("a", "a/b", Fnmatch.LeadingDirectory)).toBe(true);
    expect(matches("a", "ab/b", Fnmatch.LeadingDirectory)).toBe(false);
    expect(matches("*", "a/b", Fnmatch.Pathname | Fnmatch.LeadingDirectory)).toBe(true);
  });

  test("case folding applies to literals and ranges", () => {
    expect(matches("ABC", "abc")).toBe(false);
    expect(matches("ABC", "abc", Fnmatch.CaseFold)).toBe(true);
    expect(matches("[A-C]", "b", Fnmatch.CaseFold)).toBe(true);
    expect(matches("[[:upper:]]", "b")).toBe(false);
  });

  test("nested stars backtrack", () => {
    expect(matches("*a*b*c", "xxaxxbxxc")).toBe(true);
    expect(matches("*a*b*c", "xxaxxbxx")).toBe(false);
    expect(matches("**", "")).toBe(true);
    expect(matches("", "")).toBe(true);
    expect(matches("", "a")).toBe(false);
  });
});
