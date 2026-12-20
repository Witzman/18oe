// CLI of bin/map-background (#671): reads bin/map_background_data.rb's JSON, writes the SVG, reports the fit.
import { readFileSync, writeFileSync } from "node:fs";
import { backgroundSvg, fitAffine } from "./render/background-svg.ts";
import { buildScene } from "./render/scene.ts";
import { renderTheme } from "./render/theme.ts";
import type { Vec } from "./render/projection.ts";
import { themeById } from "./themes/index.ts";

/** View::Game::Hex: circumradius 100, LAYOUT[:pointy] steps, centre offset SIZE. */
const SIZE = 100;
const STEP = { x: (SIZE * Math.sqrt(3)) / 2, y: SIZE * 1.5 };

const [dataFile, outFile, themeId] = process.argv.slice(2);
if (!dataFile || !outFile) throw new Error("usage: map-background.ts <data.json> <out.svg> [theme]");
const { geometry, engine } = JSON.parse(readFileSync(dataFile, "utf8"));
if (engine.layout !== "pointy") throw new Error(`layout ${engine.layout}: only pointy is mapped`);
const theme = themeById(themeId || undefined);
const rt = renderTheme({ theme, tileStyle: theme.shape.tileStyle });
const scene = buildScene(geometry, rt);
const [mx, my] = engine.min as [number, number];
const pairs: [Vec, Vec][] = [];
for (const h of scene.grid.hexes) {
  const e = engine.hexes[h.id] as [number, number] | undefined;
  if (e) pairs.push([{ x: h.x, y: h.y }, { x: STEP.x * (e[0] - mx) + SIZE, y: STEP.y * (e[1] - my) + SIZE }]);
}
const fit = fitAffine(pairs);
const xs = pairs.map(([, t]) => t.x), ys = pairs.map(([, t]) => t.y);
const box = { x: Math.min(...xs) - SIZE, y: Math.min(...ys) - SIZE, width: Math.max(...xs) - Math.min(...xs) + 2 * SIZE, height: Math.max(...ys) - Math.min(...ys) + 2 * SIZE };
const svg = backgroundSvg(geometry, rt, fit, box);
writeFileSync(outFile, svg);
console.log(JSON.stringify({ hexes: pairs.length, scale: fit.scale, residual: fit.residual, box, bytes: svg.length }));
