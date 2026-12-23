import { expect, test } from "vite-plus/test";
import { isDecomposable, UrlComponent, urlPart, urlRanges } from "./url-parts";

/** Location and length of a component, and of the component with its separators. */
const ranges = (url: string): Record<string, number[]> =>
  Object.fromEntries(
    Object.entries(UrlComponent).map(([name, component]) => {
      const range = urlRanges(url).get(component);
      if (!range) return [name, []];
      const { start, end, outerStart, outerEnd, present } = range;
      return [name, [present ? start : -1, end - start, outerStart, outerEnd - outerStart]];
    }),
  );

// The tables of examples in Apple's CFURL.h.
test("the ranges of a URL with every component", () => {
  expect(ranges("scheme://user:pass@host:1/path/path2/file.html;params?query#fragment")).toEqual({
    Scheme: [0, 6, 0, 9],
    NetLocation: [9, 16, 6, 19],
    Path: [25, 21, 25, 22],
    ResourceSpecifier: [47, 21, 46, 22],
    User: [9, 4, 6, 8],
    Password: [14, 4, 13, 6],
    UserInfo: [9, 9, 6, 13],
    Host: [19, 4, 18, 6],
    Port: [24, 1, 23, 2],
    ParameterString: [47, 6, 46, 8],
    Query: [54, 5, 53, 7],
    Fragment: [60, 8, 59, 9],
  });
});

test("the places of the components a URL does not have", () => {
  expect(ranges("http://www.apple.com/hotnews/")).toEqual({
    Scheme: [0, 4, 0, 7],
    NetLocation: [7, 13, 4, 16],
    Path: [20, 9, 20, 9],
    ResourceSpecifier: [-1, 0, 29, 0],
    User: [-1, 0, 7, 0],
    Password: [-1, 0, 7, 0],
    UserInfo: [-1, 0, 7, 0],
    Host: [7, 13, 4, 16],
    Port: [-1, 0, 20, 0],
    ParameterString: [-1, 0, 29, 0],
    Query: [-1, 0, 29, 0],
    Fragment: [-1, 0, 29, 0],
  });
});

test("opaque URLs have a scheme and a resource specifier only", () => {
  expect(isDecomposable("mailto:a@b.c")).toBe(false);
  expect(isDecomposable("http://b.c/")).toBe(true);
  expect(urlPart("mailto:a@b.c", UrlComponent.ResourceSpecifier)).toBe("a@b.c");
  expect(urlPart("mailto:a@b.c", UrlComponent.Path)).toBeUndefined();
  expect(urlPart("file:///a;b.txt", UrlComponent.Path)).toBe("/a;b.txt");
});
