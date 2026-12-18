import { floatFromBits } from "../../abi/scalars";
import type { FlowSection, Insets, Size } from "./flow";
import type { CollectionHost } from "./host";
import { INSET_WORDS, SIZE_WORDS } from "./names";
import type { Path } from "./state";
import type { CollectionViews } from "./views";

export interface FlowDefaults {
  itemSize: Size;
  lineSpacing: number;
  itemSpacing: number;
  inset: Insets;
  header: Size;
  footer: Size;
}
const DELEGATE = "collectionView:layout:";

/** Asks the collection view's delegate (UICollectionViewDelegateFlowLayout) for the metrics. */
export class FlowSource {
  constructor(
    private readonly host: CollectionHost,
    private readonly views: CollectionViews,
  ) {}
  private async structure(
    delegate: number,
    selector: string,
    args: number[],
    words: number,
    path?: Path,
  ): Promise<readonly number[] | undefined> {
    if (!delegate || !this.host.responds(delegate, `${DELEGATE}${selector}`)) return undefined;
    const pointer = path ? this.views.paths.create(path) : 0;
    try {
      return (
        await this.host.sendStructure(
          delegate,
          `${DELEGATE}${selector}`,
          pointer ? [...args, pointer] : args,
          words,
        )
      ).map(floatFromBits);
    } finally {
      if (pointer) await this.host.release(pointer);
    }
  }
  private async real(delegate: number, selector: string, args: number[]) {
    if (!delegate || !this.host.responds(delegate, `${DELEGATE}${selector}`)) return undefined;
    const value = await this.host.send(delegate, `${DELEGATE}${selector}`, args);
    return typeof value === "number" ? floatFromBits(value) : undefined;
  }
  private async size(
    delegate: number,
    selector: string,
    args: number[],
    fallback: Size,
    path?: Path,
  ): Promise<Size> {
    const [width = fallback[0], height = fallback[1]] =
      (await this.structure(delegate, selector, args, SIZE_WORDS, path)) ?? [];
    return [width, height];
  }
  /** The sections of the collection view, with delegate answers over the layout's defaults. */
  async sections(view: number, layout: number, defaults: FlowDefaults): Promise<FlowSection[]> {
    const delegate = this.views.delegate(view),
      base = [view, layout],
      sections: FlowSection[] = [];
    for (const [section, count] of this.views.get(view).counts.entries()) {
      const index = [...base, section],
        [top = 0, left = 0, bottom = 0, right = 0] =
          (await this.structure(delegate, "insetForSectionAtIndex:", index, INSET_WORDS)) ??
          defaults.inset,
        items: Size[] = [];
      for (let item = 0; item < count; item++)
        items.push(
          await this.size(delegate, "sizeForItemAtIndexPath:", base, defaults.itemSize, [
            section,
            item,
          ]),
        );
      sections.push({
        inset: [top, left, bottom, right],
        lineSpacing:
          (await this.real(delegate, "minimumLineSpacingForSectionAtIndex:", index)) ??
          defaults.lineSpacing,
        itemSpacing:
          (await this.real(delegate, "minimumInteritemSpacingForSectionAtIndex:", index)) ??
          defaults.itemSpacing,
        header: await this.size(
          delegate,
          "referenceSizeForHeaderInSection:",
          index,
          defaults.header,
        ),
        footer: await this.size(
          delegate,
          "referenceSizeForFooterInSection:",
          index,
          defaults.footer,
        ),
        items,
      });
    }
    return sections;
  }
}
