export const TASK_PORT = 2;
export const HOST_PORT = 1;
export const THREAD_PORT_BASE = 0x1000;
/** mach_port_allocate names begin here, clear of the host, task and thread ports. */
export const FIRST_ALLOCATED_PORT = 0x10003;
export const PORT_NAME_STEP = 0x100;

export const Kern = {
  InvalidAddress: 1,
  ProtectionFailure: 2,
  NoSpace: 3,
  InvalidArgument: 4,
  Failure: 5,
  ResourceShortage: 6,
  AlreadyInSet: 11,
  NotInSet: 12,
  InvalidName: 15,
  InvalidRight: 17,
  InvalidValue: 18,
  InvalidCapability: 20,
  RightExists: 21,
  Terminated: 37,
  NotSupported: 46,
  SendInvalidDest: 0x1000_0003,
} as const;

export const Right = { Send: 0, Receive: 1, SendOnce: 2, PortSet: 3, DeadName: 4 } as const;
/** How a message or mach_port_insert_right passes a right on. */
export const Disposition = {
  MoveReceive: 16,
  MoveSend: 17,
  MoveSendOnce: 18,
  CopySend: 19,
  MakeSend: 20,
  MakeSendOnce: 21,
} as const;
export const MessageStatus = {
  SendInvalidData: 0x1000_0002,
  SendInvalidDest: 0x1000_0003,
  SendTimedOut: 0x1000_0004,
  SendInvalidReply: 0x1000_0009,
  ReceiveInvalidName: 0x1000_4002,
  ReceiveTimedOut: 0x1000_4003,
  ReceiveTooLarge: 0x1000_4004,
  ReceivePortDied: 0x1000_4009,
} as const;
