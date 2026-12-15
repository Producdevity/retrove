import { percentage, type ApiItem, type Tally } from "../../../runtime/ios/coverage/report";
import { node } from "../../../ui/dom";
import { icon } from "../../../ui/icons";

const CHEVRON = ["M9.5 6.5 15 12l-5.5 5.5"];
const CHECK = ["M6.5 12.5l3.8 3.8 7.4-8.4"];
const numbers = new Intl.NumberFormat("en");

export function formatCount(count: number): string {
  return numbers.format(count);
}
export function formatTally({ implemented, total }: Tally): string {
  return `${formatCount(implemented)} of ${formatCount(total)}`;
}
export function chevron(): SVGSVGElement {
  return icon(CHEVRON, "icon chevron");
}
/** A bar whose length is the share that is implemented. The figures beside it carry the value. */
export function meter(tally: Tally): HTMLElement {
  const track = node("span", "api-meter"),
    fill = node("span");
  fill.style.flexGrow = String(tally.total ? tally.implemented / tally.total : 1);
  fill.hidden = !tally.implemented;
  track.setAttribute("aria-hidden", "true");
  track.append(fill);
  return track;
}
export function meterRow(name: string, tally: Tally, open: () => void): HTMLButtonElement {
  const row = node("button", "row api-row"),
    text = node("span", "api-row-text");
  text.append(
    node("span", "api-row-name", name),
    node("span", "api-row-count", formatTally(tally)),
    meter(tally),
  );
  row.append(text, node("span", "value", `${percentage(tally)}%`), chevron());
  row.addEventListener("click", open);
  return row;
}
export function itemRow(item: ApiItem, context?: string): HTMLLIElement {
  const row = node("li", item.implemented ? "implemented" : "missing"),
    mark = node("span", "api-mark"),
    name = node("code", "", item.name);
  if (item.implemented) mark.append(icon(CHECK));
  mark.append(node("span", "visually-hidden", item.implemented ? "Implemented" : "Missing"));
  row.append(mark, name);
  const notes = [context, item.optional && !item.implemented ? "Optional" : undefined].filter(
    (note) => note !== undefined,
  );
  if (notes.length) row.append(node("span", "api-note", notes.join(" · ")));
  return row;
}
