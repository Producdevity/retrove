import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { PackageKind } from "./discover";
import type { MissingItem } from "./model";
import { scanGame } from "./scan";
import {
  ArmSubtype,
  Cpu,
  executable,
  executable64,
  FOUNDATION,
  infoPlist,
  ipa,
  LIBSTDCXX,
  LIBSYSTEM,
  MAPKIT,
  temporaryFolder,
  testLists,
  universal,
  type TestImport,
} from "./test-host";

const lists = testLists();
const IMPORTS: readonly TestImport[] = [
  { name: "_OBJC_CLASS_$_NSArray", library: FOUNDATION },
  { name: "_OBJC_CLASS_$_MKMapView", library: MAPKIT },
  { name: "_NSLog", library: FOUNDATION },
  { name: "_NSLog2", library: FOUNDATION },
  { name: "_NSMissingConstant", library: FOUNDATION, weak: true },
  { name: "_malloc", library: LIBSYSTEM },
  { name: "__ZNSs6appendEPKc", library: LIBSTDCXX },
];
const IMPORTED = [
  "class MKMapView in MapKit",
  "function NSLog2 in Foundation",
  "unlisted symbol _ZNSs6appendEPKc in libstdc++.6",
];

async function scan(archive: Buffer) {
  const path = join(await temporaryFolder(), "game.ipa");
  await writeFile(path, archive);
  return scanGame(lists, { path, kind: PackageKind.Ipa });
}
const named = (items: readonly MissingItem[] = []) =>
  items.map(({ kind, name, framework }) => `${kind} ${name} in ${framework}`).sort();

test("lists what a game needs and Retrove lacks, by framework and library", async () => {
  const game = await scan(
    ipa(
      {
        CFBundleDisplayName: "Maps &amp; Co",
        CFBundleIdentifier: "test.maps",
        CFBundleShortVersionString: "1.2",
        MinimumOSVersion: "4.3",
      },
      executable({
        imports: IMPORTS,
        selectors: ["count", "lastObject", "setRegion:", "play", "privateCall"],
        classes: { Player: ["play"] },
      }),
    ),
  );
  expect(game).toMatchObject({
    status: "scanned",
    name: "Maps & Co",
    bundleId: "test.maps",
    version: "1.2",
    minimumOS: "4.3",
    architectures: ["armv7"],
    selectorsRead: true,
    notes: [],
  });
  expect(game).not.toHaveProperty("reason");
  expect(named(game.apis?.required)).toEqual([
    "class MKMapView in MapKit",
    "function NSLog2 in Foundation",
    "selector lastObject in Foundation",
    "selector setRegion: in MapKit",
    "unlisted symbol _ZNSs6appendEPKc in libstdc++.6",
  ]);
  expect(named(game.apis?.optional)).toEqual(["constant NSMissingConstant in Foundation"]);
  expect(game.apis?.unidentified).toEqual(["privateCall"]);
});

test("a selector names every class it could belong to, the likeliest first", async () => {
  const game = await scan(ipa({}, executable({ imports: IMPORTS, selectors: ["setRegion:"] })));
  const selector = game.apis?.required.find(({ kind }) => kind === "selector");
  expect(selector?.classes).toEqual(["MKMapView", "MKRoute"]);
});

test("an encrypted game reports its imports and says its selectors are unknown", async () => {
  const game = await scan(
    ipa({}, executable({ encrypted: true, imports: IMPORTS, selectors: ["lastObject"] })),
  );
  expect(game).toMatchObject({ status: "encrypted", selectorsRead: false });
  expect(game.reason).toMatch(/encrypted.*selectors cannot be read/u);
  expect(named(game.apis?.required)).toEqual(IMPORTED);
});

test("reads the ARMv7 half of a universal game", async () => {
  const game = await scan(
    ipa(
      {},
      universal([
        { cpu: Cpu.Arm64, subtype: 0, bytes: executable64() },
        { cpu: Cpu.Arm, subtype: ArmSubtype.V6, bytes: executable({ subtype: ArmSubtype.V6 }) },
        { cpu: Cpu.Arm, subtype: ArmSubtype.V7, bytes: executable({ imports: IMPORTS }) },
      ]),
    ),
  );
  expect(game).toMatchObject({ status: "scanned", architectures: ["arm64", "armv6", "armv7"] });
  expect(game.apis?.required).toHaveLength(IMPORTED.length);
});

test("64-bit only and ARMv6 only games are listed with the reason", async () => {
  const modern = await scan(ipa({ CFBundleName: "Modern" }, executable64()));
  expect(modern).toMatchObject({
    name: "Modern",
    status: "no-32-bit-arm",
    architectures: ["arm64"],
    reason: "It has no 32-bit ARM code, only arm64",
  });
  const old = await scan(ipa({}, executable({ subtype: ArmSubtype.V6, imports: IMPORTS })));
  expect(old).toMatchObject({ status: "armv6-only", architectures: ["armv6"] });
  expect(old.reason).toContain("ARMv6");
  expect(old.apis?.required).toHaveLength(IMPORTED.length);
});

test("damaged files are described instead of thrown", async () => {
  const good = ipa({ CFBundleName: "Fine" }, executable());
  const damaged = Buffer.from(good);
  damaged.fill(0x55, damaged.indexOf("Game.app/Game") + 20, damaged.indexOf("PK\x01\x02"));
  for (const [archive, name, reason] of [
    [Buffer.from("not an archive"), "game", /ZIP/u],
    [good.subarray(0, 40), "game", /ZIP/u],
    [damaged, "Fine", /^Damaged data: ./u],
    [ipa({ CFBundleName: "Text" }, Buffer.from("#!/bin/sh\necho\n")), "Text", /not a Mach-O/u],
  ] as const) {
    const game = await scan(archive);
    expect(game).toMatchObject({ status: "unreadable", name });
    expect(game.reason).toMatch(reason);
    expect(game).not.toHaveProperty("apis");
  }
});

test("a game whose selectors or own libraries cannot be read is only partly scanned", async () => {
  const broken = await scan(
    ipa({}, executable({ imports: IMPORTS, selectors: ["count"], brokenSelectors: true })),
  );
  expect(broken).toMatchObject({ status: "partial", selectorsRead: false });
  expect(broken.apis?.required).toHaveLength(IMPORTED.length);
  const embedded = await scan(
    ipa({}, executable({ imports: [{ name: "_play", library: "@rpath/Audio.framework/Audio" }] })),
  );
  expect(embedded).toMatchObject({ status: "partial", selectorsRead: true });
  expect(embedded.reason).toContain("Audio");
  expect(embedded.apis?.required).toEqual([]);
});

test("notes a game that needs a newer iOS", async () => {
  const minimum = async (version: string) =>
    (await scan(ipa({ MinimumOSVersion: version }, executable()))).notes;
  expect(await minimum("7.1")).toEqual([]);
  expect(await minimum("10.0")).toEqual(["Needs iOS 10.0; Retrove provides iOS 7.1"]);
});

test("reads an unpacked app like its archive", async () => {
  const path = join(await temporaryFolder(), "Game.app");
  await mkdir(join(path, "Data"), { recursive: true });
  await writeFile(join(path, "Info.plist"), infoPlist({ CFBundleName: "Unpacked" }));
  await writeFile(join(path, "Game"), executable({ imports: IMPORTS }));
  await writeFile(join(path, "Data", "mainData"), "");
  const game = await scanGame(lists, { path, kind: PackageKind.App });
  expect(game).toMatchObject({ status: "scanned", name: "Unpacked" });
  expect(game.apis?.required).toHaveLength(IMPORTED.length);
  expect(game.engines).toMatchObject([{ name: "Unity", evidence: "file Data/mainData" }]);
});
