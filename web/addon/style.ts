// How the add-on draws the map (workshop #667): tiles with track as on the tile set of 18xx.games (lines), the base map
// in our style. The web UI keeps the theme's own track style.
import type { TrackStyle } from "../themes/schema.ts";

export const MAP_OPTIONS: { trackStyle: TrackStyle } = { trackStyle: "lines" };
