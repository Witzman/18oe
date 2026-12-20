// Sizes of the lines style (#667), from the tile set of 18xx.games, in side lengths (hex radius 100 there): city.rb
// SLOT_RADIUS 25, city_slot.rb edge, town_rect.rb 32 x 8, double_town_dot.rb DOT_OFFSET 12 with a pill of 30 / 26 and
// dots of 8 with a white edge of 4, single_revenue.rb r 15 (17 from 100) with a #777777 edge.
export const LINES = {
  slotRadius: 0.25, cityEdge: 0.02, townLength: 0.32, townWidth: 0.08,
  pillOffset: 0.12, pillOuter: 0.30, pillInner: 0.26, dotRadius: 0.08, dotEdge: 0.04,
  revenueRadius: 0.15, revenueRadiusBig: 0.17, revenueEdge: 0x777777,
} as const;

/** Radius of the white revenue circle: a little larger for three digits. */
export function revenueRadius(value: number): number {
  return value >= 100 ? LINES.revenueRadiusBig : LINES.revenueRadius;
}
