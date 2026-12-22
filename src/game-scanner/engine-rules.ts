export const Certainty = {
  /** Only this engine leaves such a trace. */
  Certain: "certain",
  /** A naming convention another engine could share. */
  Likely: "likely",
} as const;
export type Certainty = (typeof Certainty)[keyof typeof Certainty];
export const EngineKind = { Engine: "engine", Library: "library" } as const;
export type EngineKind = (typeof EngineKind)[keyof typeof EngineKind];

export type Trace =
  /** A file path inside the app bundle. */
  | { readonly file: RegExp }
  /** An Objective-C class the executable defines. */
  | { readonly defines: string }
  /** An Objective-C class it imports from iOS. */
  | { readonly imports: string }
  /** A system framework it links. */
  | { readonly links: string }
  /** Text in its data. */
  | { readonly text: string };
export interface EngineRule {
  readonly name: string;
  readonly kind: EngineKind;
  readonly certainty: Certainty;
  readonly traces: readonly Trace[];
}

/** The name the C++ compiler stores for a class that has virtual functions. */
function cxxType(...path: readonly string[]): Trace {
  const encoded = path.map((part) => `${part.length}${part}`).join("");
  return { text: path.length > 1 ? `N${encoded}E` : encoded };
}
function engine(name: string, ...traces: readonly Trace[]): EngineRule {
  return { name, kind: EngineKind.Engine, certainty: Certainty.Certain, traces };
}
function library(name: string, ...traces: readonly Trace[]): EngineRule {
  return { name, kind: EngineKind.Library, certainty: Certainty.Certain, traces };
}
function likely(rule: EngineRule): EngineRule {
  return { ...rule, certainty: Certainty.Likely };
}

/** Certain rules for a name come before likely ones. */
export const ENGINE_RULES: readonly EngineRule[] = [
  engine("Unity", {
    file: /^Data\/(?:mainData|globalgamemanagers|data\.unity3d|Managed\/UnityEngine[^/]*\.dll)$/u,
  }),
  engine("Unreal Engine 4", { file: /(?:^|\/)ue4commandline\.txt$/iu }),
  likely(engine("Unreal Engine 4", { file: /^cookeddata\/.+\.pak$/iu })),
  engine("Unreal Engine 3", { file: /(?:^|\/)CookedIPhone\//iu }, { text: "/CookedIPhone/" }),
  likely(engine("Unreal Engine 3", { file: /\.xxx$/iu })),
  engine("cocos2d", { defines: "CCDirector" }),
  engine(
    "cocos2d-x",
    { defines: "CCDirectorCaller" },
    cxxType("cocos2d", "CCDirector"),
    cxxType("cocos2d", "Director"),
    cxxType("cocos2d", "CCNode"),
    cxxType("cocos2d", "Node"),
  ),
  engine("SpriteKit", { imports: "SKScene" }, { imports: "SKView" }),
  likely(engine("SpriteKit", { links: "SpriteKit" })),
  engine("Corona", { file: /^resource\.car$/u }),
  engine("GameMaker", { file: /(?:^|\/)game\.ios$/u }),
  engine("Adobe AIR", { file: /^META-INF\/AIR\/application\.xml$/u }),
  likely(engine("Marmalade", { file: /(?:^|\/)(?:app|s3e)\.icf$/iu }, { text: "s3eDevice" })),
  engine("libGDX", { text: "com/badlogic/gdx/" }),
  engine("MonoGame", { file: /(?:^|\/)MonoGame\.Framework\.dll$/iu }),
  engine("Cordova or PhoneGap", { file: /^www\/(?:.+\/)?(?:cordova|phonegap)[^/]*\.js$/iu }),
  engine("Ogre", cxxType("Ogre", "Root")),
  likely(engine("Sparrow", { defines: "SPStage" })),
  library("Xamarin", { file: /(?:^|\/)(?:monotouch|Xamarin\.iOS)\.dll$/iu }),
  library("Box2D", cxxType("b2PolygonShape"), cxxType("b2ContactListener")),
  library("Bullet", cxxType("btCollisionShape"), cxxType("btDiscreteDynamicsWorld")),
  library("Chipmunk", { text: "Aborting due to Chipmunk error" }),
  library("Lua", { text: "Lua.org, PUC-Rio" }),
  library("OpenFeint", { defines: "OpenFeint" }),
  likely(library("FMOD", { file: /\.(?:fsb|fev)$/iu })),
];
