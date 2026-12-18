import { installInstanceValues } from "../../objc/instance-values";
import type { AccessorHost } from "./accessors";

const CLASS = "NSNumberFormatter";
/** NSNumberFormatterBehavior10_4, the only behavior iOS supports. */
const BEHAVIOR_10_4 = 1040;
const TEXT_ATTRIBUTE_CASES = [
  "NegativeInfinity",
  "NegativeValues",
  "Nil",
  "NotANumber",
  "PositiveInfinity",
  "PositiveValues",
  "Zero",
];
export interface ValuesHost extends AccessorHost {
  /** A retained-by-autorelease NSDecimalNumber for `text`. */
  decimal(text: string): Promise<number>;
}
export interface FormatterValues {
  /** The object a parse produces for `value`, or 0 when it falls outside the formatter's range. */
  produce(self: number, value: number): Promise<number>;
}

/** NSNumberFormatter's stored range, nil symbol, behavior and text attributes. */
export function installNumberFormatterValues(
  host: ValuesHost,
  finish: (self: number) => Promise<void>,
): FormatterValues {
  const values = installInstanceValues(
    host,
    CLASS,
    {
      objects: [
        "minimum",
        "maximum",
        "nilSymbol",
        ...TEXT_ATTRIBUTE_CASES.map((name) => `textAttributesFor${name}`),
      ],
      words: { formatterBehavior: BEHAVIOR_10_4, generatesDecimalNumbers: 0 },
      flags: { partialStringValidationEnabled: 0 },
    },
    finish,
  );
  host.method(
    CLASS,
    false,
    "nilSymbol",
    (self) => values.get(self, "nilSymbol") || host.string(""),
  );
  host.method(CLASS, true, "defaultFormatterBehavior", () => BEHAVIOR_10_4);
  host.method(CLASS, true, "setDefaultFormatterBehavior:", () => undefined);
  const bound = (self: number, name: string) => host.numberValue(values.get(self, name));
  return {
    produce: async (self, value) => {
      const minimum = bound(self, "minimum");
      const maximum = bound(self, "maximum");
      if ((minimum !== undefined && value < minimum) || (maximum !== undefined && value > maximum))
        return 0;
      return values.get(self, "generatesDecimalNumbers")
        ? host.decimal(String(value))
        : host.number(value);
    },
  };
}
