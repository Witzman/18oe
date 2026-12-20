// Province borders and impassable sides above laid tiles (workshop #667): the owner wants the track-rights
// borders recognisable on top of yellow, green and brown tiles, not covered by the tile surface.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { drawGrid } from "../render/layers/static.ts";
import { LAYERS } from "../render/map.ts";
import type { MapGeometry, MapHex } from "../render/mapdata.ts";
import { buildScene, impassableSegments, zoneSegments } from "../render/scene.ts";
import { renderTheme } from "../render/theme.ts";
import { themeById } from "../themes/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (f: string) => JSON.parse(readFileSync(join(here, "fixtures", f), "utf8"));
const base = read("map-geometry.json") as MapGeometry;
const zones = new Map((read("map-zones.json").hexes as Pick<MapHex, "id" | "borders" | "partitions">[]).map((h) => [h.id, h]));
const geometry: MapGeometry = { ...base, hexes: base.hexes.map((h) => ({ ...h, ...zones.get(h.id) })) };
const theme = renderTheme({ theme: themeById("brett"), tileStyle: "full" });
const scene = buildScene(geometry, theme);

test("borders layer sits directly above tiles", () => {
  assert.equal(LAYERS.indexOf("borders"), LAYERS.indexOf("tiles") + 1);
});

test("drawGrid puts zone dashes and walls into borders, not into the cached node", () => {
  assert.ok(zoneSegments(scene).length + impassableSegments(scene).length > 0, "fixture has borders");
  const blocks = drawGrid(scene, theme);
  const withBorders = blocks.filter((b) => b.borders && b.borders.children.length > 0);
  assert.ok(withBorders.length > 0);
  for (const b of withBorders) {
    for (const c of b.borders!.children) assert.ok(!b.node.children.includes(c));
  }
});
