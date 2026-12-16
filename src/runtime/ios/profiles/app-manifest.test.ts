import { expect, test } from "vite-plus/test";
import { LEGACY_SCREEN, TALL_SCREEN } from "../uikit/screen";
import { appProfile } from "./app-manifest";

const bundle = (info: Readonly<Record<string, unknown>>, ...files: string[]) => ({
  info,
  bundlePath: "Payload/App.app",
  has: (path: string) => files.includes(path),
});
const TALL_IMAGE = "Payload/App.app/Default-568h@2x.png";
const manifest = { Legacy: { screen: "legacy" }, Wide: { orientation: "landscape" } } as const;

test("apps without an entry keep their Info.plist orientation on the screen they support", () => {
  const profile = appProfile(
    bundle(
      {
        CFBundleIdentifier: "Other",
        UIInterfaceOrientation: "UIInterfaceOrientationLandscapeLeft",
      },
      TALL_IMAGE,
    ),
    manifest,
  );
  expect(profile.entry).toBeUndefined();
  expect(profile.screen).toBe(TALL_SCREEN);
  expect(profile.orientation).toBe(4);
  expect(profile.allowsOrientation(1)).toBe(true);
});

test("manifest entries letterbox the screen and pin the orientation family", () => {
  expect(appProfile(bundle({ CFBundleIdentifier: "Legacy" }, TALL_IMAGE), manifest).screen).toBe(
    LEGACY_SCREEN,
  );
  const wide = appProfile(bundle({ CFBundleIdentifier: "Wide" }), manifest);
  expect(wide.orientation).toBe(3);
  expect([1, 2, 3, 4].map((value) => wide.allowsOrientation(value))).toEqual([
    false,
    false,
    true,
    true,
  ]);
  expect(appProfile(bundle({ CFBundleIdentifier: "__proto__" }), manifest).entry).toBeUndefined();
});

test("only apps with a launch screen for the tall iPhone get its height", () => {
  const screen = (info: Readonly<Record<string, unknown>>, ...files: string[]) =>
    appProfile(bundle(info, ...files)).screen;
  expect(screen({}, "Payload/App.app/Default@2x.png")).toBe(LEGACY_SCREEN);
  expect(screen({}, TALL_IMAGE)).toBe(TALL_SCREEN);
  expect(screen({ UILaunchImageFile: "Splash.png" }, "Payload/App.app/Splash-568h@2x.png")).toBe(
    TALL_SCREEN,
  );
  expect(screen({ UILaunchImages: [{ UILaunchImageSize: "{320, 480}" }] })).toBe(LEGACY_SCREEN);
  expect(screen({ UILaunchImages: [{ UILaunchImageSize: "{320, 568}" }] })).toBe(TALL_SCREEN);
  expect(screen({ UILaunchStoryboardName: "Launch" })).toBe(TALL_SCREEN);
});
