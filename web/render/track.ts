// Track picture (#146, ui-spec 2.6): the axes of a tile (track-axes.ts, #144) drawn as a bed (band of
// bedWidth), sleepers (rectangles across the tangent every sleeperSpacing) and two rails (parallel
// curves at +-gauge/2). Neutral: the colour of a track never depends on who laid it (owner decision
// on #146, 2026-11-12: track is shared infrastructure; company colour sits on tokens, trains, runs
// and seals). So `track.colorMode` / `colorPart` are read but all values draw map.bed / sleeper / rail.
//
// `trackPicture` is pure geometry in hex coordinates plus an origin (no PixiJS), checked under
// `node --test`; `drawTrack` turns it into Graphics. Where two paths cross in a hex without a node
// the beds lie on top of each other, then all sleepers, then all rails (every rail is drawn).
import { Container, Graphics } from "pixi.js";
import { polyline, samplesEvery, pointAt } from "./axis-sample.ts";
import type { ZoomStage } from "./camera.ts";
import type { RenderTheme } from "./theme.ts";
import type { TrackStyle } from "../themes/schema.ts";
import type { Axis, Vec } from "./track-axes.ts";

/** A terminal track tapers over its last 30 % towards the node (ui-spec 2.6). */
export const TAPER = 0.3;
/** Width factor at the tip of a tapered track. */
export const TAPER_TIP = 0.15;
/** Track width of the lines style: 18xx.games draws track 8 wide on a hex radius of 100 (track_node_path.rb). */
export const LINE_TRACK_WIDTH = 0.08;
/** Maximum distance of polyline points (ui-spec 2.6). */
const MAX_STEP = 0.05;

type TrackDims = Pick<RenderTheme["track"], "gauge" | "railWidth" | "sleeperSpacing" | "sleeperLength" | "sleeperWidth" | "bedWidth">;

export interface TrackPicture {
  /** Closed polygons (flat x, y pairs) of the bed, one per axis. */
  beds: number[][];
  /** Closed quads of the sleepers. */
  sleepers: number[][];
  /** Open polylines (flat) of the rails, two per axis. */
  rails: number[][];
  /** Centre lines (flat), one per axis, for the simplest zoom stage. */
  lines: number[][];
}

const isNode = (e: Axis["a"]): boolean => "node" in e;

/** Width factor 0..1 at distance s from the axis start: 1, or tapering towards the node end of a terminal axis. */
export function widthFactor(axis: Axis, s: number): number {
  if (!axis.terminal) return 1;
  const tipAtEnd = isNode(axis.b) || !isNode(axis.a);
  const d = (tipAtEnd ? axis.length - s : s) / axis.length; // 0 at the tip
  if (d >= TAPER) return 1;
  return TAPER_TIP + (1 - TAPER_TIP) * Math.max(0, d / TAPER);
}

const flat = (pts: Vec[]): number[] => pts.flatMap((p) => [p.x, p.y]);

/** Offset curve of the axis by `side * halfWidth(s)` along the left normal. */
function offsetLine(axis: Axis, origin: Vec, half: (s: number) => number, side: 1 | -1): Vec[] {
  return polyline(axis, MAX_STEP, origin).map((p) => {
    const h = side * half(p.s);
    return { x: p.x - p.ty * h, y: p.y + p.tx * h };
  });
}

export function trackPicture(axes: readonly Axis[], origin: Vec, dims: TrackDims): TrackPicture {
  const out: TrackPicture = { beds: [], sleepers: [], rails: [], lines: [] };
  for (const axis of axes) {
    if (!(axis.length > 0)) continue;
    const f = (s: number) => widthFactor(axis, s);
    out.lines.push(flat(polyline(axis, MAX_STEP, origin)));
    const left = offsetLine(axis, origin, (s) => (dims.bedWidth / 2) * f(s), 1);
    const right = offsetLine(axis, origin, (s) => (dims.bedWidth / 2) * f(s), -1);
    out.beds.push(flat([...left, ...right.reverse()]));
    for (const p of samplesEvery(axis, dims.sleeperSpacing, undefined, origin)) {
      const hl = (dims.sleeperLength / 2) * f(p.s), hw = dims.sleeperWidth / 2;
      const nx = -p.ty, ny = p.tx; // left normal
      const c = (a: number, b: number): [number, number] => [p.x + nx * a * hl + p.tx * b * hw, p.y + ny * a * hl + p.ty * b * hw];
      out.sleepers.push([...c(-1, -1), ...c(1, -1), ...c(1, 1), ...c(-1, 1)]);
    }
    for (const side of [1, -1] as const) out.rails.push(flat(offsetLine(axis, origin, (s) => (dims.gauge / 2) * f(s), side)));
  }
  return out;
}

/**
 * Arc length range [from, to] of an axis drawn as a line (#669): a terminal stub into a junction (a port arrow sits
 * there, tip at the junction) stops `arrow` before it, so no line shows under the arrow or between two arrows.
 */
export function lineRange(axis: Axis, junctions: ReadonlySet<number>, arrow: number): [number, number] {
  if (!axis.terminal) return [0, axis.length];
  const at = (e: Axis["a"]) => "node" in e && junctions.has(e.node);
  const from = at(axis.a) ? Math.min(arrow, axis.length) : 0;
  const to = at(axis.b) ? Math.max(axis.length - arrow, from) : axis.length;
  return [from, to];
}

/** Flat points of the axis between arc lengths `from` and `to`, both ends included. */
export function linePoints(axis: Axis, origin: Vec, from: number, to: number): number[] {
  const n = Math.max(1, Math.ceil((to - from) / MAX_STEP));
  return Array.from({ length: n + 1 }, (_, i) => pointAt(axis, from + ((to - from) * i) / n, origin)).flatMap((p) => [p.x, p.y]);
}

/** Position of the axis ends in world coordinates (tests: bed ends sit on the edge midpoints). */
export function axisEnds(axis: Axis, origin: Vec): [Vec, Vec] {
  const a = pointAt(axis, 0, origin), b = pointAt(axis, axis.length, origin);
  return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
}

/** Containers of one tile's track, one Graphics per part so the zoom stage only toggles visibility. */
export interface TrackNode {
  node: Container;
  line: Graphics;
  bed: Graphics;
  sleepers: Graphics;
  rails: Graphics;
  style: TrackStyle;
}

/**
 * Zoom stages (ui-spec 2.8): Z0 one line per axis, Z1 bed and rails, Z2 bed, sleepers and rails.
 * (Z0 line width: the outer rail edges, so the picture does not thin out when sleepers drop away.)
 * The lines style (#667) is the centre line at every stage.
 */
export function trackVisibility(stage: ZoomStage, style: TrackStyle): { line: boolean; bed: boolean; sleepers: boolean; rails: boolean } {
  if (style === "lines") return { line: true, bed: false, sleepers: false, rails: false };
  return { line: stage === 0, bed: stage >= 1, sleepers: stage >= 2, rails: stage >= 1 };
}

export function setTrackStage(t: TrackNode, stage: ZoomStage): void {
  const v = trackVisibility(stage, t.style);
  t.line.visible = v.line;
  t.bed.visible = v.bed;
  t.sleepers.visible = v.sleepers;
  t.rails.visible = v.rails;
}

/** `junctions`: nodes where port arrows sit; in the lines style stubs into them stop at the arrow (#669). */
export function drawTrack(axes: readonly Axis[], origin: Vec, theme: RenderTheme, junctions: ReadonlySet<number> = new Set()): TrackNode {
  const t = theme.track;
  const pic = trackPicture(axes, origin, t);
  const node = new Container({ label: "track" });
  const line = new Graphics(), bed = new Graphics(), sleepers = new Graphics(), rails = new Graphics();
  const lines = t.style === "lines";
  if (lines) {
    for (const axis of axes) {
      if (!(axis.length > 0)) continue;
      const [from, to] = lineRange(axis, junctions, theme.portArrowLength);
      if (to > from) line.poly(linePoints(axis, origin, from, to), false);
    }
  } else for (const l of pic.lines) line.poly(l, false);
  line.stroke({ width: lines ? LINE_TRACK_WIDTH : t.gauge + 2 * t.railWidth, color: theme.map.rail, join: "round", cap: "butt" });
  if (!lines) {
    for (const p of pic.beds) bed.poly(p, true);
    bed.fill({ color: theme.map.bed });
    for (const q of pic.sleepers) sleepers.poly(q, true);
    sleepers.fill({ color: theme.map.sleeper });
    for (const r of pic.rails) rails.poly(r, false);
    rails.stroke({ width: t.railWidth, color: theme.map.rail, join: "round", cap: "butt" });
  }
  node.addChild(line, bed, sleepers, rails);
  return { node, line, bed, sleepers, rails, style: t.style };
}
