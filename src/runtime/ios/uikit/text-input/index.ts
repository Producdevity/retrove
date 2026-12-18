import type { UIKitHost } from "../host";
import { TextClass } from "./constants";
import { InputContext } from "./context";
import { installDictationMethods } from "./dictation-methods";
import { installDocumentMethods } from "./document-methods";
import { installEditingMethods } from "./editing-methods";
import type { Measure } from "./geometry";
import { installGeometryMethods } from "./geometry-methods";
import { installMarkedMethods } from "./marked-methods";
import { TextPositions } from "./positions";
import { installPropertyMethods } from "./property-methods";
import { InputStates, type TextInputTarget } from "./state";
import { installTokenizer } from "./tokenizer";
import { TextSystem } from "./text-system";

export type { Measure, TextBox } from "./geometry";
export type { TextInputTarget } from "./state";
export { LINE_FRAGMENT_PADDING, TextClass } from "./constants";

export interface TextInputOptions {
  /** Measures text in a font; undefined where there is no canvas. */
  readonly measure: Measure;
  /** NSMutableAttributedString's dealloc, which NSTextStorage ends with. */
  readonly storageDealloc: (self: number) => unknown;
}

export interface TextInputSystem {
  /** Adds the UITextInput selectors and traits to a text class. */
  attach(
    className: string,
    target: TextInputTarget,
    /** The width a text view's container is as wide as. */
    containerWidth?: (self: number) => number,
  ): void;
  /** Releases what an object kept; the owner calls it from its dealloc. */
  dispose(self: number): Promise<void>;
}

/** UITextInput for UITextField and UITextView, over the text and selection they already keep. */
export function installTextInput(host: UIKitHost, options: TextInputOptions): TextInputSystem {
  const positions = new TextPositions(host);
  const states = new InputStates(host);
  const text = new TextSystem(host, states, options.storageDealloc);
  installTokenizer(host);
  return {
    attach: (className, target, containerWidth) => {
      const context = new InputContext(host, className, target, positions, states, options.measure);
      installDocumentMethods(context);
      installEditingMethods(context);
      installMarkedMethods(context);
      installGeometryMethods(context);
      installPropertyMethods(context);
      installDictationMethods(context);
      if (target.kind === TextClass.View && containerWidth)
        text.installView(className, {
          text: (self) => target.text(self),
          contentWidth: containerWidth,
        });
    },
    dispose: (self) => states.dispose(self),
  };
}
