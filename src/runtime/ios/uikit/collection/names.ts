export const CollectionClass = {
  View: "UICollectionView",
  Reusable: "UICollectionReusableView",
  Cell: "UICollectionViewCell",
  Controller: "UICollectionViewController",
  Layout: "UICollectionViewLayout",
  Flow: "UICollectionViewFlowLayout",
  Attributes: "UICollectionViewLayoutAttributes",
  Invalidation: "UICollectionViewLayoutInvalidationContext",
  FlowInvalidation: "UICollectionViewFlowLayoutInvalidationContext",
  Transition: "UICollectionViewTransitionLayout",
  UpdateItem: "UICollectionViewUpdateItem",
} as const;
export const ElementKind = {
  Header: "UICollectionElementKindSectionHeader",
  Footer: "UICollectionElementKindSectionFooter",
} as const;
/** UICollectionElementCategory. */
export const ElementCategory = { Cell: 0, Supplementary: 1, Decoration: 2 } as const;
/** UICollectionViewScrollPosition option bits. */
export const ScrollPosition = {
  Top: 1,
  CenteredVertically: 2,
  Bottom: 4,
  Left: 8,
  CenteredHorizontally: 16,
  Right: 32,
} as const;
export const Key = {
  Layout: "UICollectionLayout",
  Content: "UIContentView",
  Reuse: "UIReuseIdentifier",
  Background: "UIBackgroundView",
  SelectedBackground: "UISelectedBackgroundView",
  ItemSize: "UIItemSize",
  LineSpacing: "UIMinimumLineSpacing",
  ItemSpacing: "UIMinimumInteritemSpacing",
  SectionInset: "UISectionInset",
  HeaderSize: "UIHeaderReferenceSize",
  FooterSize: "UIFooterReferenceSize",
  Direction: "UIScrollDirection",
} as const;
export const DEFAULT_ITEM_SIZE = 50;
export const DEFAULT_SPACING = 10;
export const HALF = 2;
export const SIZE_WORDS = 2;
/** Positions of the affine entries inside a CATransform3D. */
export const AFFINE = { A: 0, B: 1, C: 4, D: 5, X: 12, Y: 13 } as const;
export const AFFINE_ORDER = [AFFINE.A, AFFINE.B, AFFINE.C, AFFINE.D, AFFINE.X, AFFINE.Y] as const;
export const AFFINE_WORDS = 6;
export const INSET_WORDS = 4;
export const RECT_WORDS = 4;
/** CATransform3D has sixteen CGFloat entries. */
export const TRANSFORM_WORDS = 16;
export const IDENTITY_3D: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
