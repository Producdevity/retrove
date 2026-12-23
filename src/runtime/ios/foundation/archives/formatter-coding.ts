import type { ObjectCoding } from "./object-coding";
import { propertyCoding } from "./property-coding";

const DATE_FORMAT = "dateFormat";
const dateFormatter = propertyCoding({
  object: "locale timeZone calendar AMSymbol PMSymbol defaultDate twoDigitStartDate",
  integer: "dateStyle timeStyle formatterBehavior",
  flag: "isLenient generatesCalendarDates doesRelativeDateFormatting",
});
const NUMBER_STYLE = "numberStyle";
const numberFormatter = propertyCoding(
  {
    object: `locale positiveFormat negativeFormat decimalSeparator groupingSeparator currencyCode
      currencySymbol percentSymbol minusSign plusSign zeroSymbol nilSymbol notANumberSymbol
      positivePrefix positiveSuffix negativePrefix negativeSuffix paddingCharacter multiplier
      minimum maximum roundingIncrement`,
    integer: `formatterBehavior groupingSize secondaryGroupingSize formatWidth paddingPosition
      roundingMode minimumIntegerDigits maximumIntegerDigits minimumFractionDigits
      maximumFractionDigits minimumSignificantDigits maximumSignificantDigits`,
    flag: `usesGroupingSeparator usesSignificantDigits alwaysShowsDecimalSeparator allowsFloats
      generatesDecimalNumbers isLenient`,
  },
  async (self, reader) => {
    const formatter = Number(await reader.host.send(self, "init"));
    // Every other property refines what the style sets.
    const style = await reader.integer(NUMBER_STYLE);
    await reader.host.send(formatter, "setNumberStyle:", [style]);
    return formatter;
  },
);

/** Formatters are the properties an app gave them. */
export const FORMATTER_CODINGS: Readonly<Record<string, ObjectCoding>> = {
  NSDateFormatter: {
    async encode(self, writer) {
      await dateFormatter.encode(self, writer);
      const { host } = writer;
      // With a style the format follows from the locale.
      if ((await host.send(self, "dateStyle")) || (await host.send(self, "timeStyle"))) return;
      await writer.property(self, DATE_FORMAT, "object");
    },
    async decode(self, reader) {
      const formatter = await dateFormatter.decode(self, reader);
      const format = await reader.object(DATE_FORMAT);
      if (format) await reader.host.send(formatter, "setDateFormat:", [format]);
      return formatter;
    },
  },
  NSNumberFormatter: {
    async encode(self, writer) {
      await writer.property(self, NUMBER_STYLE, "integer");
      await numberFormatter.encode(self, writer);
    },
    decode: (self, reader) => numberFormatter.decode(self, reader),
  },
};
