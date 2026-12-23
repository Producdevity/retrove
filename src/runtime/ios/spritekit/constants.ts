/** SpriteKit class names and enumerations, as the iOS 7.1 headers declare them. */
export const SkClass = {
  Node: "SKNode",
  Scene: "SKScene",
  View: "SKView",
  Transition: "SKTransition",
  Texture: "SKTexture",
  Atlas: "SKTextureAtlas",
  Sprite: "SKSpriteNode",
  Action: "SKAction",
  Label: "SKLabelNode",
  Shape: "SKShapeNode",
  Crop: "SKCropNode",
  Effect: "SKEffectNode",
  Emitter: "SKEmitterNode",
  Video: "SKVideoNode",
  Keyframes: "SKKeyframeSequence",
  Body: "SKPhysicsBody",
  World: "SKPhysicsWorld",
  Contact: "SKPhysicsContact",
  Joint: "SKPhysicsJoint",
  PinJoint: "SKPhysicsJointPin",
  FixedJoint: "SKPhysicsJointFixed",
  SlidingJoint: "SKPhysicsJointSliding",
  SpringJoint: "SKPhysicsJointSpring",
  LimitJoint: "SKPhysicsJointLimit",
} as const;

export const BlendMode = {
  Alpha: 0,
  Add: 1,
  Subtract: 2,
  Multiply: 3,
  MultiplyX2: 4,
  Screen: 5,
  Replace: 6,
} as const;
export const ScaleMode = { Fill: 0, AspectFill: 1, AspectFit: 2, ResizeFill: 3 } as const;
export const FilteringMode = { Nearest: 0, Linear: 1 } as const;
export const TimingMode = { Linear: 0, EaseIn: 1, EaseOut: 2, EaseInEaseOut: 3 } as const;
export const HorizontalAlignment = { Center: 0, Left: 1, Right: 2 } as const;
export const VerticalAlignment = { Baseline: 0, Center: 1, Top: 2, Bottom: 3 } as const;
export const TransitionDirection = { Up: 0, Down: 1, Right: 2, Left: 3 } as const;

export const InterpolationMode = { Linear: 1, Spline: 2, Step: 3 } as const;
export const RepeatMode = { Clamp: 1, Loop: 2 } as const;

export const BOOL_MASK = 0xff;
export const HALF = 0.5;
