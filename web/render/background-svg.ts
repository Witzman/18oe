// The flat map's static ground as one SVG (#671, prototype): sea with its zones, coast gradient, foam, land with soft
// terrain, region and sea names. Same geometry and theme tokens as layers/static.ts, without PixiJS, mapped into the
// coordinates of another map (18xx.games: hex centres of View::Game::Hex) by an affine fitted on the hex centres.
import { blob, landRings, landShapes } from "./coast.ts";
import type { MapGeometry } from "./mapdata.ts";
import { REGION_LABELS, seaLabel, type BoardLabel } from "./names.ts";
import { worldCorners, type Vec } from "./projection.ts";
import { buildScene, mix, terrainMark } from "./scene.ts";
import { coastRuns, foamLayers, seaBands, simplify } from "./sea-bands.ts";
import { dashes, markGlyph, seaOfHex, zoneBorders, zoneMarks } from "./sea-zones.ts";
import type { RenderTheme } from "./theme.ts";

/** Same as BLOB_LAYERS in layers/static.ts (that module needs PixiJS). */
/** Largest deviation of the drawn coast from the smoothed one, in hex sides. */
const LAND_DETAIL = 0.01;

const BLOB_LAYERS = [{ scale: 0.95, alpha: 0.35 }, { scale: 0.62, alpha: 0.5 }] as const;

/** x' = a x + b y + c, y' = d x + e y + f. */
export interface Fit { a: number; b: number; c: number; d: number; e: number; f: number; scale: number; residual: number }

/** Least-squares affine from world points to target points (pairs of the same hex centres). */
export function fitAffine(pairs: readonly [Vec, Vec][]): Fit {
  const solve = (pick: (t: Vec) => number): [number, number, number] => {
    let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, n = 0, tx = 0, ty = 0, t1 = 0;
    for (const [p, t] of pairs) {
      const v = pick(t);
      sxx += p.x * p.x; sxy += p.x * p.y; syy += p.y * p.y; sx += p.x; sy += p.y; n++;
      tx += p.x * v; ty += p.y * v; t1 += v;
    }
    const m = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
    const r = [tx, ty, t1];
    const det = (q: number[][]) => q[0]![0]! * (q[1]![1]! * q[2]![2]! - q[1]![2]! * q[2]![1]!) - q[0]![1]! * (q[1]![0]! * q[2]![2]! - q[1]![2]! * q[2]![0]!) + q[0]![2]! * (q[1]![0]! * q[2]![1]! - q[1]![1]! * q[2]![0]!);
    const d = det(m);
    const col = (i: number) => det(m.map((row, k) => row.map((v, j) => (j === i ? r[k]! : v))));
    return [col(0) / d, col(1) / d, col(2) / d];
  };
  const [a, b, c] = solve((t) => t.x);
  const [d, e, f] = solve((t) => t.y);
  let residual = 0;
  for (const [p, t] of pairs) residual = Math.max(residual, Math.hypot(a * p.x + b * p.y + c - t.x, d * p.x + e * p.y + f - t.y));
  return { a, b, c, d, e, f, scale: Math.sqrt(Math.abs(a * e - b * d)), residual };
}

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
const num = (v: number) => (Math.round(v * 10) / 10).toString();
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function backgroundSvg(geometry: MapGeometry, theme: RenderTheme, fit: Fit, box: { x: number; y: number; width: number; height: number }): string {
  const scene = buildScene(geometry, theme);
  const { map } = theme;
  const at = (p: Vec): Vec => ({ x: fit.a * p.x + fit.b * p.y + fit.c, y: fit.d * p.x + fit.e * p.y + fit.f });
  const w = (v: number) => num(v * fit.scale);
  // Whole target units (a hundredth of a hex side), relative steps after the first point: a fraction of the size.
  const poly = (ps: readonly Vec[], closed = true) => {
    if (!ps.length) return "";
    let px = 0, py = 0;
    const steps = ps.map((p, i) => {
      const q = at(p), x = Math.round(q.x), y = Math.round(q.y);
      const s = i === 0 ? `M${x} ${y}` : `${x - px} ${y - py}`;
      px = x; py = y;
      return s;
    });
    return `${steps[0]}l${steps.slice(1).join(" ")}${closed ? "z" : ""}`;
  };
  const out: string[] = [];
  const add = (s: string) => out.push(s);

  const medHexes = [...seaOfHex(geometry.sea_zones)].filter(([, g]) => g === "mediterranean").map(([id]) => scene.grid.byId.get(id)).filter((h) => !!h);
  const medPath = medHexes.map((h) => poly(worldCorners(scene.grid, h))).join("");

  add(`<defs><clipPath id="med"><path d="${medPath}"/></clipPath><clipPath id="board"><rect x="${num(box.x)}" y="${num(box.y)}" width="${num(box.width)}" height="${num(box.height)}"/></clipPath></defs>`);
  add(`<rect x="${num(box.x)}" y="${num(box.y)}" width="${num(box.width)}" height="${num(box.height)}" fill="${hex(map.seaNorth)}"/>`);
  add(`<path d="${medPath}" fill="${hex(map.seaMed)}" stroke="${hex(map.seaMed)}" stroke-width="${w(0.03)}"/>`);

  const rings = landRings(scene, { round: theme.coastRound, noise: theme.coastNoise });
  const runs = rings.flatMap(coastRuns);
  const bands = seaBands(theme.seaReach, theme.seaCoastAlpha);
  const strokeRuns = (color: (alpha: number) => number, list: { width: number; alpha: number }[], detail: number, opacity = false) =>
    list.map((b) => `<path d="${runs.map((r) => poly(simplify(r.points, b.width * detail), r.closed)).join("")}" fill="none" stroke="${hex(color(b.alpha))}"${opacity ? ` stroke-opacity="${b.alpha}"` : ""} stroke-width="${w(b.width)}" stroke-linejoin="round"/>`).join("");
  add(`<g clip-path="url(#board)">${strokeRuns((a) => mix(map.seaNorth, map.seaCoast, a), bands, 0.05)}</g>`);
  add(`<g clip-path="url(#med)">${strokeRuns((a) => mix(map.seaMed, map.seaCoast, a), bands, 0.05)}</g>`);

  const zoneLines: string[] = [];
  for (const border of zoneBorders(geometry.hexes)) {
    const h = scene.grid.byId.get(border.hex);
    if (!h) continue;
    const c = worldCorners(scene.grid, h);
    for (const [p, q] of dashes(c[(border.edge + 5) % 6]!, c[border.edge]!, theme.seaZoneDash, theme.seaZoneGap)) zoneLines.push(poly([p, q], false));
  }
  add(`<path d="${zoneLines.join("")}" fill="none" stroke="${hex(map.seaZoneLine)}" stroke-width="${w(theme.seaZoneWidth)}"/>`);
  const seas = seaOfHex(geometry.sea_zones);
  const r = theme.seaMarkRadius;
  for (const m of zoneMarks(geometry.hexes)) {
    const c = at(m);
    add(`<circle cx="${num(c.x)}" cy="${num(c.y)}" r="${w(r)}" fill="${hex(seas.get(m.hex) === "mediterranean" ? map.seaMarkMed : map.seaMarkNorth)}" stroke="${hex(map.seaMarkRing)}" stroke-width="${w(r * theme.seaMarkRing)}"/>`);
    const g = markGlyph(m.x, m.y, r);
    add(`<path d="${g.one.map((l) => poly(l, false)).join("")}" fill="none" stroke="${hex(map.seaMarkInk)}" stroke-width="${w(g.width)}" stroke-linecap="round"/>`);
    add(`<path d="${poly(g.wave, false)}" fill="none" stroke="${hex(map.seaMarkInk)}" stroke-width="${w(g.width * 0.45)}" stroke-linecap="round"/>`);
  }

  add(`<g clip-path="url(#board)">${strokeRuns(() => map.coastFoam, foamLayers(theme.coastFoamWidth, theme.coastFoamAlpha), 0.05, true)}</g>`);
  for (const { outer, holes } of landShapes(rings)) {
    add(`<path d="${poly(simplify(outer.points, LAND_DETAIL))}${holes.map((h) => poly(simplify(h.points, LAND_DETAIL))).join("")}" fill="${hex(map.land)}" fill-rule="evenodd"/>`);
  }
  add(`<path d="${rings.map((ring) => poly(simplify(ring.points, LAND_DETAIL))).join("")}" fill="none" stroke="${hex(map.landLow)}" stroke-opacity="0.8" stroke-width="${w(0.035)}"/>`);
  const colorOf = { hill: map.landHigh, mountain: map.mountain, water: map.water } as const;
  for (const kind of theme.terrainBlobAlpha > 0 ? (["water", "hill", "mountain"] as const) : []) {
    for (const h of geometry.hexes) {
      if ((scene.levelOf.get(h.id) ?? 0) === 0 || terrainMark(h)?.kind !== kind) continue;
      for (const l of BLOB_LAYERS) add(`<path d="${poly(blob(scene, h.id, l.scale, 0.3, 1))}" fill="${hex(colorOf[kind])}" fill-opacity="${l.alpha * theme.terrainBlobAlpha}"/>`);
    }
  }

  const text = (label: BoardLabel, size: number, color: number, alpha: number, italic: boolean) => {
    const lines = label.lines.map((line, i) => {
      const p = at({ x: label.x, y: label.y + (i - (italic ? 0 : (label.lines.length - 1) / 2)) * size * 1.15 });
      return `<text x="${num(p.x)}" y="${num(p.y)}">${esc(line)}</text>`;
    });
    return `<g font-family="Georgia, serif" font-weight="bold"${italic ? ' font-style="italic"' : ""} font-size="${w(size)}" text-anchor="middle" dominant-baseline="central" fill="${hex(color)}" fill-opacity="${alpha}">${lines.join("")}</g>`;
  };
  if (theme.seaNameAlpha > 0) for (const m of zoneMarks(geometry.hexes)) add(text(seaLabel(m.zone, m, theme.seaMarkRadius + theme.seaNameSize * 0.9), theme.seaNameSize, map.seaName, theme.seaNameAlpha, true));
  if (theme.zoneNameAlpha > 0) for (const l of REGION_LABELS) add(text(l, theme.zoneNameSize, map.zoneName, theme.zoneNameAlpha, false));

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${num(box.x)} ${num(box.y)} ${num(box.width)} ${num(box.height)}" width="${num(box.width)}" height="${num(box.height)}">${out.join("")}</svg>\n`;
}
