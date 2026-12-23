import { floatBits } from "../abi/scalars";
import { Argument } from "../objc/host";
import { installInstanceValues } from "../objc/instance-values";
import { AttributedText } from "../uikit/text/attributed-model";
import { ATTACHMENT_CHARACTER } from "../uikit/text/attribute-fixing";
import { TextAttribute } from "../uikit/text/symbols";
import { boxFrom, Class, EMPTY_BOX, type Box, type TextKitHost } from "./host";

const BOUNDS =
  "attachmentBoundsForTextContainer:proposedLineFragment:glyphPosition:characterIndex:";
const IMAGE = "imageForBounds:textContainer:characterIndex:";
const BOX_WORDS = 4;
/** Where the character index follows a container, a rectangle and a point. */
const NO_LINE = [0, 0, 0, 0, 0, 0] as const;

/** NSTextAttachment, which UIKit text measures and draws in place of its character. */
export function installAttachments(host: TextKitHost): void {
  const { service, text } = host;
  service.hostClass(Class.Attachment, "NSObject");
  const boxes = new Map<number, Box>();
  const values = installInstanceValues(
    service,
    Class.Attachment,
    { objects: ["image", "contents", "fileType", "fileWrapper"] },
    (self) => {
      boxes.delete(self);
      service.destroy(self);
    },
  );
  host.method(Class.Attachment, "initWithData:ofType:", async (self, args) => {
    await values.hold(self, "contents", args(Argument.First));
    await values.hold(self, "fileType", args(Argument.Second));
    return self;
  });
  host.floats(Class.Attachment, "bounds", (self) => boxes.get(self) ?? EMPTY_BOX);
  host.method(Class.Attachment, "setBounds:", (self, args) => {
    boxes.set(self, boxFrom(args, 0));
  });
  /** The image to show: its own, or the one its contents hold. */
  const image = async (self: number): Promise<number> => {
    const own = values.get(self, "image"),
      contents = values.get(self, "contents");
    if (own || !contents) return own;
    const decoded = Number(
      await service.send(service.classNamed("UIImage"), "imageWithData:", [contents]),
    );
    await values.hold(self, "image", decoded);
    return decoded;
  };
  host.method(Class.Attachment, "image", image);
  host.method(Class.Attachment, IMAGE, image);
  host.floats(Class.Attachment, BOUNDS, async (self) => {
    const own = boxes.get(self);
    if (own?.some(Boolean)) return own;
    const shown = await image(self);
    return shown ? [0, 0, ...host.images().size(shown)] : EMPTY_BOX;
  });
  text.styles.parts.attachment = async (pointer, index) => {
    const bounds = await host.sendFloats(pointer, BOUNDS, [0, ...NO_LINE, index], BOX_WORDS);
    const [, y = 0, width = 0, height = 0] = bounds;
    const shown = Number(await service.send(pointer, IMAGE, [...bounds.map(floatBits), 0, index]));
    return {
      ...{ y, width, height },
      draw: shown
        ? (context, x, top) => host.images().drawImage(shown, context, x, top, width, height)
        : undefined,
    };
  };
  service.method(
    "NSAttributedString",
    true,
    "attributedStringWithAttachment:",
    async (_klass, args) => {
      const model = new AttributedText({ retain: (pointer) => service.retain(pointer) });
      model.assign(
        ATTACHMENT_CHARACTER,
        new Map([[TextAttribute.Attachment, args(Argument.First)]]),
      );
      const made = text.strings.create(model);
      model.clear();
      await text.strings.release(model);
      return made;
    },
  );
}
