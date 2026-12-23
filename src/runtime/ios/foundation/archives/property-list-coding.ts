/** NSKeyedArchiver's own methods for a property list that stands in the object itself. */
export const PropertyListCoding = {
  Encode: "_encodePropertyList:forKey:",
  Decode: "_decodePropertyListForKey:",
} as const;
