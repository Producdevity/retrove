import { Argument } from "../../objc/host";
import { sectionViewIndex, SectionView } from "./model";
import type { ReuseKind } from "./reuse";
import type { TableApi } from "./table-api";

/** Reuse identifiers: registering classes and nibs, and dequeuing cells and header or footer views. */
export function installTablePools(api: TableApi): void {
  const { tables, host } = api;
  for (const [kind, label] of [
    ["cell", "CellReuseIdentifier"],
    ["header", "HeaderFooterViewReuseIdentifier"],
  ] as const satisfies readonly (readonly [ReuseKind, string])[])
    for (const [selector, nib] of [
      [`registerClass:for${label}:`, false],
      [`registerNib:for${label}:`, true],
    ] as const)
      api.method(selector, (self, args) =>
        tables.pools.register(
          self,
          { nib, value: args(Argument.First) },
          kind,
          host.text(args(Argument.Second)),
        ),
      );
  api.method("dequeueReusableCellWithIdentifier:", (self, args) =>
    tables.dequeue(self, host.text(args(Argument.First))),
  );
  api.method("dequeueReusableCellWithIdentifier:forIndexPath:", (self, args) =>
    tables.dequeue(self, host.text(args(Argument.First)), true),
  );
  api.method("dequeueReusableHeaderFooterViewWithIdentifier:", (self, args) =>
    tables.pools.dequeue(self, "header", host.text(args(Argument.First)), false),
  );
  for (const [selector, kind] of [
    ["headerViewForSection:", SectionView.Header],
    ["footerViewForSection:", SectionView.Footer],
  ] as const)
    api.method(
      selector,
      (self, args) =>
        tables.get(self).sectionViews[sectionViewIndex(args(Argument.First), kind)] ?? 0,
    );
}
