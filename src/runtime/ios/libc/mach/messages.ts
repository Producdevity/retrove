import { read32, write32, type GuestMemory } from "../../../memory/guest-memory";
import { registerValue, type ThreadWait } from "../../threads/thread-types";
import { endingBy } from "../../threads/timed-wait";
import type { SystemImport } from "../system/types";
import { Disposition, MessageStatus as Status, Right } from "./constants";
import type { MachPort, PortSpace, QueuedMessage } from "./port-space";

/** mach_msg_header_t. */
const Header = { Bits: 0, Size: 4, Remote: 8, Local: 12, Id: 20, Bytes: 24 } as const;
const Option = {
  Send: 1,
  Receive: 2,
  ReceiveLarge: 4,
  SendTimeout: 0x10,
  ReceiveTimeout: 0x100,
} as const;
const Arg = {
  Message: 0,
  Options: 1,
  SendSize: 2,
  ReceiveSize: 3,
  Name: 4,
  Timeout: 5,
} as const;
const COMPLEX = 0x8000_0000;
const DISPOSITION_MASK = 0x1f;
const LOCAL_SHIFT = 8;
const WORD_MASK = 3;
/** The trailer the receiver asked for grows with each element; every one starts type 0, size. */
const TRAILER_SIZES: readonly number[] = Object.values({
  Null: 8,
  Sequence: 12,
  Sender: 20,
  Audit: 52,
});
const TRAILER_SHIFT = 24;
const TRAILER_MASK = 0xf;
const Trailer = { Size: 4, Sequence: 8, Uid: 12, Gid: 16 } as const;
const MOBILE = 501;
const NO_SENDERS = 70;
/** mach_no_senders_notification_t: the header, an NDR record and the count. */
const NOTIFICATION_BYTES = 36;
const NOTIFICATION_NDR = 28;
/** The low bytes of NDR_record that say little-endian integers and ASCII text. */
const LITTLE_ENDIAN_NDR = 1;

/** The right a receiver gets from the disposition a sender passed. */
export const received = (disposition: number): number =>
  disposition === Disposition.MakeSendOnce || disposition === Disposition.MoveSendOnce
    ? Disposition.MoveSendOnce
    : disposition && Disposition.MoveSend;

/** A no-senders notification, sent through the send-once right its registration gave. */
export function noSendersMessage(notify: number): QueuedMessage {
  const bytes = new Uint8Array(NOTIFICATION_BYTES),
    view = new DataView(bytes.buffer);
  view.setUint32(Header.Bits, Disposition.MoveSendOnce << LOCAL_SHIFT, true);
  view.setUint32(Header.Size, NOTIFICATION_BYTES, true);
  view.setUint32(Header.Local, notify, true);
  view.setUint32(Header.Id, NO_SENDERS, true);
  view.setUint32(NOTIFICATION_NDR, LITTLE_ENDIAN_NDR, true);
  return { bytes };
}

/** mach_msg between ports of the one task: a queue per port, with blocking sends and receives. */
export class MachMessages {
  constructor(
    private readonly cpu: GuestMemory,
    private readonly ports: PortSpace,
  ) {}

  readonly call: SystemImport = (a) => {
    // Read before the send can wait: other threads own the registers by the time it goes on.
    const message = a(Arg.Message),
      options = a(Arg.Options),
      sendSize = a(Arg.SendSize),
      room = a(Arg.ReceiveSize),
      name = a(Arg.Name),
      timeout = a(Arg.Timeout);
    const receive = () =>
      options & Option.Receive ? this.#receive(message, options, room, name, timeout) : 0;
    if (!(options & Option.Send)) return receive();
    const sent = this.#send(message, options, sendSize, timeout);
    if (typeof sent === "number") return sent || receive();
    let next: number | ThreadWait | undefined;
    const wait = (): unknown => {
      if (next === undefined) {
        const status = sent.wait();
        if (status === undefined) return undefined;
        next = registerValue(status) || receive();
        if (typeof next !== "number") endingBy(wait, next.wait.until);
      }
      return typeof next === "number" ? next : next.wait();
    };
    return { wait: endingBy(wait, sent.wait.until) };
  };

  /** mach_msg_send and mach_msg_receive, whose header says how large the buffer is and which port it is for. */
  readonly send: SystemImport = (a) => {
    const at = a(Arg.Message);
    return this.#send(at, Option.Send, read32(this.cpu, at + Header.Size), 0);
  };
  readonly receive: SystemImport = (a) => {
    const at = a(Arg.Message),
      room = read32(this.cpu, at + Header.Size),
      name = read32(this.cpu, at + Header.Local);
    return this.#receive(at, Option.Receive, room, name, 0);
  };
  /** Gives up the reply right a message that is not answered or not sent holds. */
  readonly destroy: SystemImport = (a) => {
    const at = a(Arg.Message),
      bits = read32(this.cpu, at),
      remote = read32(this.cpu, at + Header.Remote);
    if (bits & COMPLEX) throw new Error("Guest destroyed a Mach message with rights or memory");
    const right = received(bits & DISPOSITION_MASK);
    if (remote && right)
      this.ports.modify(
        remote,
        right === Disposition.MoveSendOnce ? Right.SendOnce : Right.Send,
        -1,
      );
  };

  /** Waits for `poll`, or until the option's timeout calls `late`. */
  #until(
    poll: () => number | undefined,
    timed: boolean,
    timeout: number,
    late: () => number,
  ): number | ThreadWait {
    const deadline = timed ? performance.now() + timeout : Infinity;
    const attempt = (): number | undefined =>
      poll() ?? (performance.now() >= deadline ? late() : undefined);
    return attempt() ?? { wait: endingBy(attempt, deadline) };
  }

  #send(at: number, options: number, size: number, timeout: number) {
    if (size < Header.Bytes || size & WORD_MASK) return Status.SendInvalidData;
    const bytes = this.cpu.read(at, size).slice(),
      view = new DataView(bytes.buffer);
    const bits = view.getUint32(Header.Bits, true),
      target = view.getUint32(Header.Remote, true),
      reply = view.getUint32(Header.Local, true),
      remote = bits & DISPOSITION_MASK,
      local = (bits >>> LOCAL_SHIFT) & DISPOSITION_MASK;
    if (bits & COMPLEX) throw new Error("Guest sent a Mach message that carries rights or memory");
    const port = this.ports.receiver(target);
    if (!port || this.ports.insert(target, remote)) return Status.SendInvalidDest;
    if (reply && this.ports.insert(reply, local)) return Status.SendInvalidReply;
    view.setUint32(Header.Bits, received(local) | (received(remote) << LOCAL_SHIFT), true);
    view.setUint32(Header.Size, size, true);
    view.setUint32(Header.Remote, reply, true);
    view.setUint32(Header.Local, target, true);
    const once = received(remote) === Disposition.MoveSendOnce;
    const enqueue = (): number | undefined => {
      if (!port.alive) return Status.SendInvalidDest;
      if (!once && port.queue.length >= port.queueLimit) return undefined;
      port.queue.push({ bytes });
      this.ports.modify(target, once ? Right.SendOnce : Right.Send, -1);
      return 0;
    };
    const giveUp = (): number => {
      this.#undo(target, remote);
      if (reply) this.#undo(reply, local);
      return Status.SendTimedOut;
    };
    return this.#until(enqueue, (options & Option.SendTimeout) !== 0, timeout, giveUp);
  }

  /** Drops the right a message that was never queued had added; a moved one is the caller's again. */
  #undo(name: number, disposition: number): void {
    if (disposition === Disposition.MakeSendOnce) this.ports.modify(name, Right.SendOnce, -1);
    else if (disposition === Disposition.MakeSend || disposition === Disposition.CopySend)
      this.ports.modify(name, Right.Send, -1);
  }

  #receive(at: number, options: number, room: number, name: number, timeout: number) {
    const source = this.ports.get(name);
    if (!source?.alive) return Status.ReceiveInvalidName;
    const poll = (): number | undefined => {
      if (!source.alive) return Status.ReceivePortDied;
      const port = this.ports.waiting(source);
      return port && this.#deliver(port, at, options, room);
    };
    return this.#until(
      poll,
      (options & Option.ReceiveTimeout) !== 0,
      timeout,
      () => Status.ReceiveTimedOut,
    );
  }

  #deliver(port: MachPort, at: number, options: number, room: number): number {
    const message = port.queue[0];
    if (!message) return Status.ReceiveInvalidName;
    const { bytes } = message,
      elements = (options >>> TRAILER_SHIFT) & TRAILER_MASK,
      trailer = TRAILER_SIZES[Math.min(elements, TRAILER_SIZES.length - 1)] ?? 0;
    if (bytes.length + trailer > room) {
      if (room >= Header.Bytes) {
        this.cpu.write(at, bytes.subarray(0, Header.Bytes));
        write32(this.cpu, at + Header.Local, port.name);
      }
      if (!(options & Option.ReceiveLarge)) port.queue.shift();
      return Status.ReceiveTooLarge;
    }
    port.queue.shift();
    const end = new Uint8Array(trailer),
      view = new DataView(end.buffer);
    view.setUint32(Trailer.Size, trailer, true);
    if (trailer > Trailer.Sequence) view.setUint32(Trailer.Sequence, port.sequence, true);
    if (trailer > Trailer.Uid) {
      view.setUint32(Trailer.Uid, MOBILE, true);
      view.setUint32(Trailer.Gid, MOBILE, true);
    }
    port.sequence++;
    this.cpu.write(at, bytes);
    this.cpu.write(at + bytes.length, end);
    return 0;
  }
}
