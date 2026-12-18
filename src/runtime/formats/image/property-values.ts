/** The plain values an ImageIO property dictionary holds. */
export type PropertyValue = string | number | boolean | readonly PropertyValue[] | PropertyRecord;
export interface PropertyRecord {
  [key: string]: PropertyValue;
}
