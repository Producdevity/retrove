export const GcClass = {
  Controller: "GCController",
  Element: "GCControllerElement",
  Axis: "GCControllerAxisInput",
  Button: "GCControllerButtonInput",
  Pad: "GCControllerDirectionPad",
  Gamepad: "GCGamepad",
  GamepadSnapshot: "GCGamepadSnapshot",
  Extended: "GCExtendedGamepad",
  ExtendedSnapshot: "GCExtendedGamepadSnapshot",
} as const;
export const GcNotification = {
  Connected: "GCControllerDidConnectNotification",
  Disconnected: "GCControllerDidDisconnectNotification",
} as const;
/** GCControllerPlayerIndexUnset. */
export const PLAYER_UNSET = -1;

/** The values of a gamepad, in the order of the fields of Apple's snapshot structures. */
export const Field = {
  DpadX: 0,
  DpadY: 1,
  ButtonA: 2,
  ButtonB: 3,
  ButtonX: 4,
  ButtonY: 5,
  LeftShoulder: 6,
  RightShoulder: 7,
  LeftStickX: 8,
  LeftStickY: 9,
  RightStickX: 10,
  RightStickY: 11,
  LeftTrigger: 12,
  RightTrigger: 13,
} as const;
/** A GCGamepad has the fields before the sticks; a GCExtendedGamepad has all. */
export const FieldCount = { Gamepad: 8, Extended: 14 } as const;
