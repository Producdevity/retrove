/** EXT_map_buffer_range access bits. */
export const MapAccess = {
  Read: 0x1,
  Write: 0x2,
  InvalidateRange: 0x4,
  InvalidateBuffer: 0x8,
  FlushExplicit: 0x10,
  Unsynchronized: 0x20,
} as const;
export const ALL_MAP_ACCESS: number = Object.values(MapAccess).reduce((all, bit) => all | bit, 0);
