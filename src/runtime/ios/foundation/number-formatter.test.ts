import { describe, expect, it } from "vite-plus/test";
import { formatNumber, parseNumber } from "./number-formatter";
import { Style, applyStyle, newState } from "./number-format/state";
import { applyPattern, patternOf } from "./number-format/pattern";

const EN = "en_US";
const styled = (style: number) => newState(style);
describe("NSNumberFormatter", () => {
  it("formats plain, decimal, currency, percent and scientific styles", () => {
    expect(formatNumber(styled(Style.None), 1234.5, EN)).toBe("1234");
    expect(formatNumber(styled(Style.Decimal), 1234.5678, EN)).toBe("1,234.568");
    expect(formatNumber(styled(Style.Currency), -1234.5, EN)).toBe("-$1,234.50");
    expect(formatNumber(styled(Style.Percent), 0.456, EN)).toBe("46%");
    expect(formatNumber(styled(Style.Scientific), 1234.5, EN)).toBe("1.2345E3");
  });
  it("formats with the locale's separators and currency position", () => {
    const state = styled(Style.Currency);
    state.text.set("currencyCode", "EUR");
    expect(formatNumber(state, 1234.5, "de_DE")).toBe("1.234,50 €");
    expect(formatNumber(styled(Style.Decimal), 1234.5, "fr_FR")).toMatch(/^1\s234,5$/u);
  });
  it("honors digit counts, grouping, rounding mode and symbol overrides", () => {
    const state = styled(Style.Decimal);
    state.minimumFraction = 2;
    state.grouping = false;
    expect(formatNumber(state, 1234.5, EN)).toBe("1234.50");
    state.minimumFraction = 0;
    state.maximumFraction = 0;
    state.roundingMode = 2;
    expect(formatNumber(state, 2.9, EN)).toBe("2");
    state.roundingMode = 3;
    expect(formatNumber(state, 2.1, EN)).toBe("3");
    state.roundingMode = 4;
    expect(formatNumber(state, 2.5, EN)).toBe("2");
    expect(formatNumber(state, 3.5, EN)).toBe("4");
    state.grouping = true;
    state.text.set("groupingSeparator", "'");
    expect(formatNumber(state, 1234567, EN)).toBe("1'234'567");
    state.roundingIncrement = 5;
    expect(formatNumber(state, 12, EN)).toBe("10");
  });
  it("round trips ICU patterns", () => {
    const state = styled(Style.None);
    applyPattern(state, "#,##0.00;(#,##0.00)", EN);
    expect(formatNumber(state, -1234.5, EN)).toBe("(1,234.50)");
    expect(patternOf(state, EN)).toBe("#,##0.00;(#,##0.00)");
    applyPattern(state, "¤#,##0.00", EN);
    expect(state.style).toBe(Style.Currency);
    expect(formatNumber(state, 5, EN)).toBe("$5.00");
    applyStyle(state, Style.Percent);
    expect(patternOf(state, EN)).toBe("#,##0%");
  });
  it("parses with prefix, separators and a range", () => {
    expect(parseNumber(styled(Style.Percent), "45%", 0, EN)).toEqual({ value: 0.45, consumed: 3 });
    expect(parseNumber(styled(Style.Decimal), "1,234.5 apples", 0, EN)).toEqual({
      value: 1234.5,
      consumed: 7,
    });
    expect(parseNumber(styled(Style.Percent), "45", 0, EN)).toBeUndefined();
    expect(parseNumber({ ...styled(Style.Percent), lenient: true }, "45", 0, EN)?.value).toBe(0.45);
    expect(parseNumber(styled(Style.Currency), "-$1,234.50", 0, EN)?.value).toBe(-1234.5);
    expect(parseNumber(styled(Style.Decimal), "abc", 0, EN)).toBeUndefined();
    expect(parseNumber(styled(Style.Decimal), "x12", 1, EN)?.value).toBe(12);
  });
});
