import { expect, it } from "vite-plus/test";
import { browserName } from "./browser-name";

const WEBKIT = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
const CHROMIUM = "AppleWebKit/537.36 (KHTML, like Gecko)";
const MAC = "(Macintosh; Intel Mac OS X 10_15_7)";
const IPHONE = "(iPhone; CPU iPhone OS 17_5 like Mac OS X)";

it.each([
  [
    `${IPHONE} ${WEBKIT} Version/17.5 Mobile/15E148 Safari/604.1`,
    5,
    "Safari 17.5 on iPhone, iOS 17.5",
  ],
  [
    `${IPHONE} ${WEBKIT} CriOS/126.0.1 Mobile/15E148 Safari/604.1`,
    5,
    "Chrome 126 on iPhone, iOS 17.5",
  ],
  [
    `(iPhone; CPU iPhone OS 18_7 like Mac OS X) ${WEBKIT} Version/26.1 Mobile/15E148 Safari/604.1`,
    5,
    "Safari 26.1 on iPhone, iOS 18.7 or later",
  ],
  [`${MAC} ${WEBKIT} Version/18.2 Safari/605.1.15`, 5, "Safari 18.2 on iPad"],
  [`${MAC} ${WEBKIT} Version/18.2 Safari/605.1.15`, 0, "Safari 18.2 on Mac"],
  [
    `(Linux; Android 10; K) ${CHROMIUM} Chrome/131.0.0.0 Mobile Safari/537.36`,
    5,
    "Chrome 131 on Android",
  ],
  [
    `(Windows NT 10.0; Win64; x64) ${CHROMIUM} Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86`,
    0,
    "Edge 131.0 on Windows",
  ],
  ["(X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", 0, "Firefox 133.0 on Linux"],
])("names %s with %i touch points", (agent, touchPoints, name) => {
  const userAgent = `Mozilla/5.0 ${agent}`;
  expect(browserName({ userAgent, touchPoints, installed: false })).toBe(name);
  expect(browserName({ userAgent, touchPoints, installed: true })).toBe(`${name}, installed app`);
});
