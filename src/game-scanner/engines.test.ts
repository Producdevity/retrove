import { expect, test } from "vite-plus/test";
import { apiUsage } from "../runtime/ios/coverage/usage";
import { parseMachO } from "../runtime/ios/macho/macho";
import { detectEngines } from "./engines";
import { executable, framework, type TestExecutable } from "./test-host";

const SPRITEKIT = framework("SpriteKit");
function detect(files: readonly string[], options?: TestExecutable) {
  const image = options && parseMachO(executable(options));
  return detectEngines({ files, ...(image ? { image, usage: apiUsage(image) } : {}) }).map(
    ({ name, certainty }) => `${name}: ${certainty}`,
  );
}

test("recognises engines by the files they put in the app", () => {
  for (const [file, expected] of [
    ["Data/Managed/UnityEngine.dll", "Unity: certain"],
    ["Data/globalgamemanagers", "Unity: certain"],
    ["ue4commandline.txt", "Unreal Engine 4: certain"],
    ["cookeddata/game/content/paks/game-ios.pak", "Unreal Engine 4: likely"],
    ["CookedIPhone/Core.xxx", "Unreal Engine 3: certain"],
    ["Maps/Entry.xxx", "Unreal Engine 3: likely"],
    ["resource.car", "Corona: certain"],
    ["game.ios", "GameMaker: certain"],
    ["META-INF/AIR/application.xml", "Adobe AIR: certain"],
    ["app.icf", "Marmalade: likely"],
    ["www/js/cordova-2.9.0.js", "Cordova or PhoneGap: certain"],
    ["Sounds/music.fsb", "FMOD: likely"],
  ] as const)
    expect(detect(["Info.plist", file]), file).toEqual([expected]);
  expect(detect(["Assets.car", "Data/levels.dat", "sound.caf"])).toEqual([]);
});

test("recognises engines by the classes, imports and text of the executable", () => {
  const scene = [{ name: "_OBJC_CLASS_$_SKScene", library: SPRITEKIT }];
  for (const [options, expected] of [
    [{ classes: { CCDirector: ["runWithScene:"] } }, ["cocos2d: certain"]],
    [{ text: ["N7cocos2d10CCDirectorE"] }, ["cocos2d-x: certain"]],
    [
      { text: ["N7cocos2d8DirectorE", "14b2PolygonShape"] },
      ["cocos2d-x: certain", "Box2D: certain"],
    ],
    [{ text: ["/CookedIPhone/UE3CommandLine.txt"] }, ["Unreal Engine 3: certain"]],
    [{ imports: scene }, ["SpriteKit: certain"]],
    [{ imports: [{ name: "_SKVersion", library: SPRITEKIT }] }, ["SpriteKit: likely"]],
    [{ text: ["CCDirector", "SKScene"] }, []],
  ] satisfies readonly (readonly [TestExecutable, readonly string[]])[])
    expect(detect([], options)).toEqual(expected);
});
