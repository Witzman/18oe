// The map facade (ui-spec 2.3, #44): the only thing panels know about the map.
//
//   const map = await mountMap(el, geometry);   // geometry = GET /map
//   map.setState(game); map.setTargets({ hexes, kind }); map.on("hex", ({ hex }) => ...);
//
// One PixiJS Application, eleven layer containers in the spec's order (LAYERS). The flat layers
// (land, grid, tiles, overlay) hold one container per height level, each carrying the camera matrix
// of its level (projection.levelMatrix); their content is drawn once in flat world coordinates, so
// moving the camera only sets matrices. A RenderLayer per level draws them level by level (land,
// grid, tiles, overlay of the sea level, then of the land level, ...), so a raised hex covers the
// lines and tiles of the lower hexes behind it. Drawing happens on demand (no running ticker).
//
// Cities, towns, off-boards, tokens (#147): flat parts in the tile container, standing tokens in the
// objects layer, revenue shields and token symbols in the labels layer (from Z2).
// Built here: sea and land plates in theme colours, hex lines, province borders, terrain signs
// with costs, tile surfaces with per-hex redraw, hover and valid targets, pan/zoom/centre/fly,
// block culling, redraw on oe:themechange, the preview of a chosen tile or token (setPreview, #48,
// preview.ts). Stored but drawn by later issues: setLayers apart from terrainCost (#151),
// showRoutes (#155), labels (#149).
// Walls (#145): one container per level in the walls layer, drawn in unit screen coordinates
// (zoom 1, pan 0) and carried by position = pan, scale = zoom; redrawn in build() (theme or tile
// height change), not on pan or zoom. A laid tile raises its hex by heightTile: when the set of
// tiled hexes changes, setState rebuilds the scene.
import { Application, Container, Graphics, Matrix, RenderLayer, Text } from "pixi.js";
import type { Game, GameState, HexChange } from "../types.ts";
import { THEME_CHANGED } from "../ui/theme-switch.ts";
import { between, centerOn, clampPan, fit, frame, maxZoom, panBy, zoomAt, zoomStage, Z1_FROM, Z2_FROM, type Viewport } from "./camera.ts";
import { drawCoast, drawGrid, drawPlate, drawWalls, type Block } from "./layers/static.ts";
import { drawTileSurface } from "./layers/tiles.ts";
import { drawTrack, setTrackStage, type TrackNode } from "./track.ts";
import { buildRunScene, type MapRun, type RunScene } from "./layers/runs.ts";
import { findFerries, type Ferry } from "./ferries.ts";
import { drawFerryLine } from "./layers/ferry.ts";
import { drawPortMark } from "./layers/port.ts";
import { nameLabels, nameVisible } from "./names.ts";
import { portCornerSide, portMarks, type PortMark } from "./ports.ts";
import { BADGE_FILL, drawNodes, drawRevenueCircle, drawTargetCity, inkOn, makeBadge, makeToken, type Ring } from "./layers/nodes.ts";
import type { Badge } from "./board.ts";
import { citySlots, companyIndex, labelAt, revenueAll, revenueNow, shieldAt, medallionExtent, slotsNear, type Slot } from "./stones.ts";
import { hexesNear, hexIsFingerSized, inertiaStep, INERTIA_STOP, pushSample, releaseVelocity, type Sample } from "./touch.ts";
import { h as el_ } from "../ui/dom.ts";
import { txt } from "../ui/text.ts";
import { hexFrame, tileGeometry, type Revenue, type TileGeometry, type TileParts } from "./track-axes.ts";
import type { MapGeometry } from "./mapdata.ts";
import { levelMatrix, mapCenter, pick, project, unproject, worldCorners, type Vec, type View } from "./projection.ts";
import { boxOnScreen, buildScene, COST_AT, terrainMark, type Scene } from "./scene.ts";
import { currentRenderTheme, type RenderTheme } from "./theme.ts";
import { changedHexes, signatures, type TileSignatures } from "./tilestate.ts";
import { buildPreview, type PreviewNode } from "./preview.ts";

export const LAYERS = ["sea", "seaMarks", "land", "walls", "grid", "tiles", "borders", "overlay", "routes", "objects", "labels", "ui"] as const;
export type LayerName = (typeof LAYERS)[number];
/** Flat layers with one container per height level. */
const LEVELED = ["land", "grid", "tiles", "borders", "overlay"] as const satisfies readonly LayerName[];
type Leveled = (typeof LEVELED)[number];

export interface MapTargets {
  hexes?: string[];
  cities?: { hex: string; city: number }[];
  kind: string;
}
export type MapPreview = { hex: string; tile: string; rotation: number } | { hex: string; city: number; corp: string } | null;
export interface MapLayers {
  zones?: boolean;
  seaways?: boolean;
  oeRoute?: boolean;
  terrainCost?: boolean;
  ownership?: boolean;
  lastRuns?: boolean;
}
export type MapEvent = "hex" | "city" | "hover";
export interface MapEventData {
  hex: string | null;
  /** Engine city index and slot of a "city" event (a click on a token slot; "hex" fires as well). */
  city?: number;
  slot?: number;
}

export interface MapOptions {
  /** Overrides the theme camera (dev page and screenshots: ?pitch=60&yaw=0). */
  camera?: { pitch?: number; yaw?: number };
  /** Cache each static block as a texture (ui-spec 2.3). Off by default, see README of #44 measurements. */
  cache?: boolean;
  /** Where the theme comes from (tests); default: the theme on the root element. */
  theme?: () => RenderTheme;
  /** Company tokens as 18xx.games draws them (#618): a flat badge in these colours. Undefined: the theme's token. */
  badge?: (corp: string) => Badge | undefined;
}

export interface MapStats {
  /** Scene build plus first frame, ms. */
  buildMs: number;
  themeMs: number | null;
  stateMs: number | null;
  /** Hexes redrawn by the last setState. */
  stateHexes: number;
  frameMs: number | null;
  blocks: number;
  visibleBlocks: number;
}

export interface MapView {
  setState(game: Game | GameState): void;
  setTargets(targets: MapTargets | null): void;
  setPreview(preview: MapPreview): void;
  setLayers(layers: MapLayers): void;
  /** The proposed run of a company as bands on the track (#155); null removes it. Display only. */
  showRoutes(run: MapRun | null): void;
  /** Fly to a hex id or a corporation id (its tokens, else its home). False if unknown. */
  flyTo(target: string): boolean;
  /** Centre on a corporation's home station, zoomed in to at least the theme's homeZoom (#415). */
  flyHome(corp: string): boolean;
  on(event: MapEvent, handler: (data: MapEventData) => void): () => void;
  /** Whole map in view (key `0`). */
  fit(animate?: boolean): void;
  readonly view: View;
  readonly scene: Scene;
  layer(name: LayerName): Container;
  /** Screen position of a hex top centre (tests, screenshots). */
  hexOnScreen(id: string): Vec | null;
  /** Resolves after the next frame is drawn. */
  rendered(): Promise<void>;
  stats(): MapStats;
  destroy(): void;
}

function reducedMotion(theme: RenderTheme): boolean {
  if (!theme.motion.enabled) return true;
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
}

/** Drag threshold, hit radius and touch gesture values are theme tokens (shape.dragPx, hitPx, hitTouchPx, dragTouchPx; motion.inertiaMs, doubleTapMs). */
/** Below this element size in px the map keeps its last size (hidden or collapsed element). */
const MIN_SIZE = 64;

export async function mountMap(el: HTMLElement, geometry: MapGeometry, options: MapOptions = {}): Promise<MapView> {
  const t0 = performance.now();
  const readTheme = () => {
    const t = (options.theme ?? currentRenderTheme)();
    return { ...t, camera: { ...t.camera, ...options.camera } };
  };
  let theme = readTheme();
  const app = new Application();
  // Resolution capped at 2: a 3x iPad canvas costs 2.25x the fill rate for no visible gain (#259, #159).
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  await app.init({
    background: theme.ui.bg, antialias: true, autoStart: false, sharedTicker: false,
    resolution: dpr, autoDensity: true, width: el.clientWidth >= MIN_SIZE ? el.clientWidth : 800, height: el.clientHeight >= MIN_SIZE ? el.clientHeight : 600, preference: "webgl",
  });
  app.ticker.stop();
  const canvas = app.canvas;
  // The canvas follows the element's size and never sets it (no feedback through layout).
  // Not cssText: that would wipe the CSS width/height autoDensity set, and a 2x canvas would be 2x the element on a retina iPad.
  Object.assign(canvas.style, { position: "absolute", left: "0", top: "0", display: "block", touchAction: "none" });
  if (getComputedStyle(el).position === "static") el.style.position = "relative";
  el.style.overflow = "hidden";
  el.append(canvas);
  if (el.tabIndex < 0) el.tabIndex = 0;

  const layers = Object.fromEntries(LAYERS.map((n) => {
    const c = new Container({ label: n });
    app.stage.addChild(c);
    return [n, c];
  })) as Record<LayerName, Container>;

  layers.objects.sortableChildren = true; // tokens nearer the viewer cover those behind (zIndex = screen y)

  // Per-build state (rebuilt on theme change).
  let scene!: Scene;
  let levelRL: RenderLayer[] = [];
  let levelNodes: Record<Leveled, Container[]> = { land: [], grid: [], tiles: [], borders: [], overlay: [] };
  let wallNodes: Container[] = [];
  let seaLevel!: Container;
  let seaMarksLevel!: Container;
  let blocks: Block[] = [];
  let tileNodes = new Map<string, Container>();
  let trackNodes = new Map<string, TrackNode>();
  /** Standing tokens and text marks (token symbols, revenue shields, tile labels) per hex. */
  interface TokenObj { c: Container; at: Vec; z: number; sym: Text; symWidth: number; symHeight: number; flat: boolean }
  interface Mark { text: Text; at: Vec; z: number }
  let tokenObjs = new Map<string, TokenObj[]>();
  let marks = new Map<string, Mark[]>();
  const frame3 = hexFrame(geometry.layout.edge_vectors);
  const geomCache = new Map<string, TileGeometry>();
  let targetG: Graphics[] = [];
  let hoverG!: Graphics;
  let costs: { id: string; text: Text; at: Vec; z: number }[] = [];
  /** Place names (#455), screen space like the costs. */
  let names: { id: string; text: Text; at: Vec; z: number }[] = [];
  let printed = new Map<string, string>();

  // Session state.
  const vp = (): Viewport => ({ width: app.renderer.screen.width, height: app.renderer.screen.height })  // CSS px (renderer.width is already CSS px in Pixi v8);
  let view: View = { pitch: theme.camera.pitch, yaw: theme.camera.yaw, zoom: 10, panX: 0, panY: 0, centerX: 0, centerY: 0 };
  let baseZoom = 10;
  let state: GameState | null = null;
  let sigs: TileSignatures = new Map();
  let nodeSigs: TileSignatures = new Map();
  let entries = new Map<string, HexChange>();
  let targets: MapTargets | null = null;
  let preview: MapPreview = null;
  let shownLayers: MapLayers = { terrainCost: true };
  let run: MapRun | null = null;
  let runScene: RunScene | null = null;
  let hover: string | null = null;
  let cacheRes = 0;
  const handlers = new Map<MapEvent, Set<(d: MapEventData) => void>>();
  const stats: MapStats = { buildMs: 0, themeMs: null, stateMs: null, stateHexes: 0, frameMs: null, blocks: 0, visibleBlocks: 0 };
  void preview;

  const emit = (e: MapEvent, d: MapEventData) => handlers.get(e)?.forEach((h) => h(d));

  function clearLayers() {
    runScene = null; // its objects are destroyed with the layers below; drawRun() builds it again
    for (const rl of levelRL) { rl.detachAll(); rl.destroy(); }
    levelRL = [];
    for (const n of LAYERS) for (const c of layers[n].removeChildren()) c.destroy({ children: true });
  }

  function build() {
    clearLayers();
    printed = new Map(geometry.hexes.filter((h) => h.color && h.color !== "white" && h.color !== "blue").map((h) => [h.id, h.color!]));
    scene = buildScene(geometry, theme, tiledHexes());
    const c = mapCenter(scene.grid);
    view = { ...view, centerX: c.x, centerY: c.y };
    seaLevel = layers.sea.addChild(new Container({ label: "level0" }));
    seaMarksLevel = layers.seaMarks.addChild(new Container({ label: "level0" }));
    levelNodes = { land: [], grid: [], tiles: [], borders: [], overlay: [] };
    wallNodes = [];
    const wallGraphics = drawWalls(scene, { ...view, zoom: 1, panX: 0, panY: 0 }, theme);
    scene.levels.forEach((z, i) => {
      const rl = new RenderLayer();
      app.stage.addChildAt(rl, 2 + i);
      levelRL.push(rl);
      for (const n of LEVELED) {
        const c = layers[n].addChild(new Container({ label: `level${i} z=${z}` }));
        levelNodes[n].push(c);
        rl.attach(c);
        if (n === "land") {
          // The walls of this level come right after its tops: higher hexes cover them, lower ones do not.
          const w = layers.walls.addChild(new Container({ label: `walls${i} z=${z}` }));
          w.addChild(wallGraphics[i]!);
          wallNodes.push(w);
          rl.attach(w);
        }
      }
    });
    blocks = [];
    if (theme.camera.pitch === 0) {
      // Flat map (#100): one sea surface and one soft land surface instead of hex plates.
      const coast = drawCoast(scene, theme);
      seaLevel.addChild(coast.sea);
      levelNodes.land[Math.min(1, scene.levels.length - 1)]!.addChild(coast.land);
    } else {
      for (const plate of scene.plates) {
        const b = drawPlate(scene, plate, theme);
        (plate.level === 0 ? seaLevel : levelNodes.land[plate.level]!).addChild(b.node);
        blocks.push(b);
      }
    }
    for (const b of drawGrid(scene, theme)) {
      levelNodes.grid[b.level]!.addChild(b.node);
      if (b.borders) levelNodes.borders[b.level]!.addChild(b.borders);
      blocks.push(b);
    }
    cacheRes = 0;
    stats.blocks = blocks.length;
    // Tiles: printed and laid.
    tileNodes = new Map();
    trackNodes = new Map();
    tokenObjs = new Map();
    marks = new Map();
    for (const id of new Set([...printed.keys(), ...entries.keys(), ...geometry.hexes.filter((h) => h.paths?.length || hasNodes(h)).map((h) => h.id)])) drawTile(id);
    nodeSigs = computeNodeSigs();
    // Overlay: targets per level, one hover outline.
    targetG = levelNodes.overlay.map((c) => c.addChild(new Graphics()));
    hoverG = new Graphics();
    drawTargets();
    previewNode = null;
    drawPreview();
    hover = null;
    // Terrain costs (screen space, labels layer).
    costs = [];
    const fontFamily = theme.font.body;
    for (const g of scene.grid.hexes) {
      const mark = terrainMark(scene.hexById.get(g.id)!);
      if (!mark || theme.terrainSymbols > 0) continue; // #450: the signs carry the cost
      const text = new Text({
        text: String(mark.cost), resolution: dpr,
        style: { fontFamily, fontSize: 11, fontWeight: "600", fill: theme.map.label, stroke: { color: theme.map.labelHalo, width: 3, join: "round" } },
      });
      text.anchor.set(0, 0.5);
      layers.labels.addChild(text);
      costs.push({ id: g.id, text, at: { x: g.x + COST_AT.x, y: g.y + COST_AT.y }, z: g.z });
    }
    // Place names (#455): below the city, from the name zoom and for the hovered hex.
    names = [];
    for (const l of nameLabels(geometry.hexes)) {
      const g = scene.grid.byId.get(l.id);
      if (!g) continue;
      const text = new Text({
        text: l.name, resolution: dpr,
        style: { fontFamily, fontSize: 10, fontWeight: "600", fill: theme.map.label, stroke: { color: theme.map.labelHalo, width: 3, join: "round" } },
      });
      text.anchor.set(0.5, 0);
      text.visible = false;
      layers.labels.addChild(text);
      names.push({ id: l.id, text, at: { x: g.x, y: g.y }, z: g.z });
    }
    app.renderer.background.color = theme.ui.bg;
    drawRun();
  }

  /** The proposed run (#155): bands on the track, rings and shields; rebuilt whenever the tiles or the theme are. */
  function drawRun() {
    runScene?.destroy();
    runScene = null;
    if (!run || run.routes.length === 0) return;
    const nodeRevenue = (hex: string, node: number): number | null => {
      const p = partsOf(hex);
      const n = [...(p?.cities ?? []), ...(p?.towns ?? []), ...(p?.double_towns ?? []), ...(p?.offboards ?? [])].find((x) => x.node === node);
      return n ? revenueNow(n.revenue, phaseColors()) : null;
    };
    runScene = buildRunScene({
      run, theme, color: corpColor(run.corporation), dpr,
      world: {
        neighbors: (id) => scene.hexById.get(id)?.neighbors,
        geometry: (id) => geomOf(id),
        origin: (id) => { const g = scene.grid.byId.get(id); return g ? { x: g.x, y: g.y } : null; },
      },
      levels: levelNodes.overlay, labels: layers.labels,
      levelOf: (id) => scene.levelOf.get(id) ?? 0, zOf: (id) => scene.grid.byId.get(id)?.z ?? 0,
      stopRevenue: nodeRevenue,
    });
  }

  /** Hexes raised by a laid tile, with the tile colour. ASSUMPTION: an entry whose colour differs from the printed one (so a hex that only reports its printed tile because of tokens stays low). */
  function tiledHexes(): Map<string, string> {
    const out = new Map<string, string>();
    for (const [id, e] of entries) {
      const color = e.tile.color;
      if (color && color !== "white" && color !== "blue" && color !== printed.get(id)) out.set(id, color);
    }
    return out;
  }

  const hasNodes = (p: TileParts) => !!(p.cities?.length || p.towns?.length || p.double_towns?.length || p.offboards?.length || p.junction !== undefined);

  /** Parts of the tile on hex id: the laid tile from the catalog, else the printed one (rotation 0). */
  function partsOf(id: string): TileParts | undefined {
    const laid = entries.get(id)?.tile;
    // A hex with tokens but no laid tile reports its printed tile, which is not in the catalog: draw the printed parts.
    return (laid && geometry.tiles?.[laid.name]) || scene.hexById.get(id);
  }

  /** Axes and nodes of that tile. Cached per tile and rotation. */
  function geomOf(id: string): TileGeometry | null {
    const laid = entries.get(id)?.tile;
    const parts = partsOf(id);
    if (!parts || !(parts.paths?.length || hasNodes(parts))) return null;
    const key = laid && geometry.tiles?.[laid.name] ? `${laid.name}|${laid.rotation}` : `printed|${id}`;
    let geom = geomCache.get(key);
    if (!geom) geomCache.set(key, (geom = tileGeometry(parts, laid ? laid.rotation : 0, frame3)));
    return geom;
  }

  // ---- game state seen by the nodes (tokens, home rings, revenue) ----------------------------

  /** Company colour: the theme's `companies` token (#99); unknown ids fall back to the placeholders company.c1..c6 by list position. */
  const corpColor = (corp: string) => options.badge?.(corp)?.color ?? theme.companies[corp]?.bg ?? theme.company[`c${companyIndex(state?.corporations ?? [], corp, 6) + 1}` as keyof typeof theme.company];
  const homeHexes = (corp: string) => (geometry.homes ?? []).filter((h) => h.corporation === corp).map((h) => h.hex);
  const phaseColors = () => state?.meta.phase?.tiles ?? ["yellow"];
  /** Tokens per city of the hex: corporation ids per slot. */
  const tokensOf = (id: string) => entries.get(id)?.tokens ?? [];
  const minSlotsOf = (id: string) => tokensOf(id).reduce<number[]>((m, t) => { m[t.city] = t.corporations.length; return m; }, []);

  /** Slots of the tile on hex id (hex coordinates), for drawing, tokens and hit tests. */
  function slotsOf(id: string): Slot[] {
    const parts = partsOf(id), geom = geomOf(id);
    if (!parts || !geom) return [];
    return citySlots(parts, geom.nodes, theme.slotRadius, minSlotsOf(id));
  }

  /** Home token (light ring at the foot) or reserved home slot (dashed ring). ASSUMPTION: the home city is city 0, its first free slot. */
  function ringsOf(id: string, slots: Slot[]): Ring[] {
    if (!state) return [];
    const out: Ring[] = [];
    const taken = new Set<string>();
    tokensOf(id).forEach((t) => t.corporations.forEach((c, i) => {
      if (!c) return;
      taken.add(`${t.city}/${i}`);
      if (!homeHexes(c).includes(id)) return;
      const slot = slots.find((s) => s.city === t.city && s.slot === i);
      if (slot) out.push({ slot, kind: "home", color: corpColor(c) });
    }));
    for (const corp of state.corporations) {
      if (corp.closed || !homeHexes(corp.id).includes(id)) continue;
      if (tokensOf(id).some((t) => t.corporations.includes(corp.id))) continue;
      const slot = slots.find((s) => s.city === 0 && !taken.has(`0/${s.slot}`));
      if (!slot) continue;
      taken.add(`0/${slot.slot}`);
      out.push({ slot, kind: "reserved", color: corpColor(corp.id) });
    }
    return out;
  }

  /** What the nodes of a hex show that does not come from state.map: rings, colours, revenue now. Compared per setState. */
  function nodeSig(id: string): string {
    const parts = partsOf(id);
    if (!parts || !hasNodes(parts)) return "";
    const colors = phaseColors();
    const revs = [...(parts.cities ?? []), ...(parts.towns ?? []), ...(parts.double_towns ?? [])].map((n) => revenueNow(n.revenue, colors));
    return JSON.stringify([ringsOf(id, slotsOf(id)).map((r) => [r.kind, r.slot.city, r.slot.slot, r.color]), revs, tokensOf(id).flatMap((t) => t.corporations.map((c) => c && corpColor(c)))]);
  }

  const computeNodeSigs = (): TileSignatures => new Map(geometry.hexes.map((x) => [x.id, nodeSig(x.id)] as const).filter(([, v]) => v !== ""));

  function mark(id: string, text: string, at: Vec, z: number) {
    const t = new Text({
      text, resolution: dpr,
      style: { fontFamily: theme.font.body, fontSize: 10, fontWeight: "700", fill: theme.map.label, stroke: { color: theme.map.labelHalo, width: 3, join: "round" } },
    });
    t.anchor.set(0.5);
    t.visible = false;
    layers.labels.addChild(t);
    const m = marks.get(id) ?? [];
    m.push({ text: t, at, z });
    marks.set(id, m);
  }

  function dropMarks(id: string) {
    for (const m of marks.get(id) ?? []) m.text.destroy();
    marks.delete(id);
    for (const t of tokenObjs.get(id) ?? []) { t.c.destroy({ children: true }); t.sym.destroy(); }
    tokenObjs.delete(id);
  }

  /** A red hex (printed tile colour red, no laid tile): name and revenue for the revenue box (#453). */
  function redHexOf(id: string, parts: TileParts): { name?: string; revenue?: Revenue; city: boolean } | undefined {
    if (entries.get(id)?.tile || printed.get(id) !== "red") return undefined;
    const off = parts.offboards?.[0], city = parts.cities?.[0];
    const revenue = off?.revenue ?? city?.revenue;
    return revenue === undefined ? undefined : { name: scene.hexById.get(id)?.name, revenue, city: !off };
  }

  // #452: the ferry lines are found once from `ports` and the paths of the sea hexes
  let ferryMap: Map<string, Ferry> | undefined;
  const ferryOfPath = (): Map<string, Ferry> => {
    if (!ferryMap) {
      ferryMap = new Map();
      for (const f of findFerries([...scene.hexById.values()], geometry.ports)) for (const k of f.paths) ferryMap.set(k, f);
    }
    return ferryMap;
  };

  // #451: the port marks per hex, from `ports`
  let portMap: Map<string, PortMark[]> | undefined;
  const portsOf = (id: string): PortMark[] => {
    if (!portMap) {
      portMap = new Map();
      for (const m of portMarks(geometry.ports)) portMap.set(m.hex, [...(portMap.get(m.hex) ?? []), m]);
    }
    return portMap.get(id) ?? [];
  };

  function drawTile(id: string) {
    const g = scene.grid.byId.get(id);
    if (!g) return;
    const old = tileNodes.get(id);
    if (old) { old.destroy({ children: true }); tileNodes.delete(id); trackNodes.delete(id); }
    dropMarks(id);
    const color = entries.get(id)?.tile.color ?? printed.get(id);
    const surface = drawTileSurface(scene.grid, g, color, theme);
    const geom = geomOf(id);
    // the ferry lines of a printed sea hex are drawn as a blue line, not as track
    const isFerry = (a: { path: number }) => !entries.get(id)?.tile && ferryOfPath().has(`${id}#${a.path}`);
    const axes = (geom?.axes ?? []).filter((a) => !isFerry(a));
    const ferryAxes = (geom?.axes ?? []).filter(isFerry);
    const ports = portsOf(id);
    if (!surface && !geom && !ports.length) return;
    const node = new Container({ label: id });
    const origin = { x: g.x, y: g.y };
    if (surface) node.addChild(surface);
    if (ferryAxes.length) {
      const ferry = ferryOfPath().get(`${id}#${ferryAxes[0]!.path}`)!;
      const at = ferryAxes.findIndex((a) => ferry.label === `${id}#${a.path}`);
      node.addChild(drawFerryLine(ferryAxes, origin, theme, at >= 0 ? { axis: at, distance: ferry.distance } : undefined));
    }
    if (axes.length) {
      const t = drawTrack(axes, origin, theme, new Set((geom?.nodes ?? []).filter((n) => n.kind === "junction").map((n) => n.node)));
      setTrackStage(t, zoomStage(view.zoom));
      node.addChild(t.node);
      trackNodes.set(id, t);
    }
    const parts = partsOf(id);
    if (geom && parts && hasNodes(parts)) {
      const slots = slotsOf(id);
      const patronage = Object.keys(entries.get(id)?.patronage ?? {}).length ? (parts.cities ?? []).map((_, i) => i) : [];
      node.addChild(drawNodes({ parts, nodes: geom.nodes, axes, frame: frame3, origin, rings: ringsOf(id, slots), patronage, minSlots: minSlotsOf(id), redHex: redHexOf(id, parts) }, theme));
      // Tokens: standing cylinders in the objects layer, symbol on top from Z2.
      const objs: TokenObj[] = [];
      for (const t of tokensOf(id)) {
        t.corporations.forEach((corp, i) => {
          const s = corp && slots.find((x) => x.city === t.city && x.slot === i);
          if (!corp || !s) return;
          const badge = options.badge?.(corp);
          const c = badge ? makeBadge(theme, badge.color) : makeToken(theme, corpColor(corp));
          layers.objects.addChild(c);
          const sym = new Text({ text: corp, resolution: dpr, style: { fontFamily: badge ? "Arial" : theme.font.body, fontSize: 11, fontWeight: "700", fill: badge ? badge.ink : inkOn(corpColor(corp), theme) } });
          sym.anchor.set(0.5);
          sym.visible = false;
          layers.labels.addChild(sym);
          objs.push({ c, sym, symWidth: sym.width, symHeight: sym.height, flat: !!badge, at: { x: g.x + s.pos.x, y: g.y + s.pos.y }, z: g.z });
        });
      }
      if (objs.length) tokenObjs.set(id, objs);
      // Revenue shields (from Z2): cities and towns by the phase now, double towns on revenue_loc, off-boards all phases.
      const colors = phaseColors();
      for (const n of redHexOf(id, parts) && theme.offboardBox > 0 ? [] : geom.nodes) {
        const part = [...(parts.cities ?? []), ...(parts.towns ?? []), ...(parts.double_towns ?? []), ...(parts.offboards ?? [])].find((x) => x.node === n.node);
        const v = revenueNow(part?.revenue, colors);
        const text = n.kind === "offboard" ? revenueAll(part?.revenue) : v ? String(v) : null;
        if (!text) continue;
        const slotsN = n.kind === "city" ? (parts.cities?.find((c) => c.node === n.node)?.slots ?? 1) : 1;
        const at = shieldAt(n, medallionExtent(slotsN, theme.slotRadius), frame3);
        if (theme.track.style === "lines" && n.kind !== "offboard" && v) node.addChild(drawRevenueCircle(v, { x: g.x + at.x, y: g.y + at.y }, theme));
        else mark(id, text, { x: g.x + at.x, y: g.y + at.y }, g.z);
      }
    }
    if (parts?.labels?.length) {
      const at = labelAt(frame3);
      mark(id, parts.labels.join(""), { x: g.x + at.x, y: g.y + at.y }, g.z);
    }
    // Port marks (#459): at the corner of the hex side the entry names that faces water, between the tracks that run
    // through the side middles (a corner lies at (v_a + v_b) / 3 from the centre; ASSUMPTION: drawn at 0.72 of that),
    // an offshore port in the middle of its sea hex.
    for (const m of ports) {
      const ev = geometry.layout.edge_vectors;
      let at = { x: g.x, y: g.y };
      if (m.side !== "offshore") {
        const other = portCornerSide(m.side, (s) => { const n = scene.hexById.get(id)?.neighbors[s]; return n ? scene.hexById.get(n)?.kind : undefined; });
        const a = ev[m.side], b = ev[other];
        if (!a || !b) continue;
        at = { x: g.x + (a[0] + b[0]) * 0.24, y: g.y + (a[1] + b[1]) * 0.24 };
      }
      node.addChild(drawPortMark(m.kind, at, theme));
    }
    levelNodes.tiles[scene.levelOf.get(id)!]!.addChild(node);
    tileNodes.set(id, node);
  }

  function drawTargets() {
    targetG.forEach((g) => g.clear());
    for (const id of targets?.hexes ?? []) {
      const h = scene.grid.byId.get(id);
      if (!h) continue;
      const g = targetG[scene.levelOf.get(id)!]!;
      g.poly(worldCorners(scene.grid, h).flatMap((p) => [p.x, p.y]))
        .fill({ color: theme.map.valid, alpha: theme.targetAlpha })
        .stroke({ width: theme.focusLine * 0.6, color: theme.map.valid });
    }
    drawCityTargets();
  }

  function drawCityTargets() {
    for (const c of targets?.cities ?? []) {
      const h = scene.grid.byId.get(c.hex);
      if (!h) continue;
      drawTargetCity(targetG[scene.levelOf.get(c.hex)!]!, slotsOf(c.hex).filter((s) => s.city === c.city), { x: h.x, y: h.y }, theme);
    }
  }

  /** The preview of the chosen action (#48, #174) on top of its hex; see preview.ts. */
  let previewNode: PreviewNode | null = null;
  const PREVIEW_TRACK = "\u0000preview";
  function drawPreview() {
    if (previewNode && !previewNode.node.destroyed) previewNode.node.destroy({ children: true });
    trackNodes.delete(PREVIEW_TRACK);
    previewNode = buildPreview(preview, {
      scene, theme, frame: frame3, tiles: geometry.tiles, slotsOf, corpColor,
      tokensIn: (hex, city) => tokensOf(hex).find((t) => t.city === city)?.corporations.filter(Boolean).length ?? 0,
    });
    if (!previewNode) return;
    levelNodes.overlay[previewNode.level]!.addChild(previewNode.node);
    if (previewNode.track) {
      setTrackStage(previewNode.track, zoomStage(view.zoom));
      trackNodes.set(PREVIEW_TRACK, previewNode.track);
    }
  }

  function drawHover() {
    hoverG.clear();
    hoverG.removeFromParent();
    const h = hover ? scene.grid.byId.get(hover) : undefined;
    if (!h) return;
    levelNodes.overlay[scene.levelOf.get(h.id)!]!.addChild(hoverG);
    hoverG.poly(worldCorners(scene.grid, h).flatMap((p) => [p.x, p.y])).stroke({ width: theme.focusLine, color: theme.map.selected, join: "round" });
    canvas.style.cursor = targets?.hexes?.includes(h.id) ? "pointer" : "";
  }

  /** Camera to containers: matrices, culling, zoom-stage detail, cost positions, cache resolution. */
  function applyView() {
    const { width, height } = vp();
    const mats = scene.levels.map((z) => {
      const m = levelMatrix(view, z);
      return new Matrix(m.a, m.b, m.c, m.d, m.tx, m.ty);
    });
    seaLevel.setFromMatrix(mats[0]!);
    seaMarksLevel.setFromMatrix(mats[0]!);
    for (const n of LEVELED) levelNodes[n].forEach((c, i) => c.setFromMatrix(mats[i]!));
    for (const w of wallNodes) { w.position.set(view.panX, view.panY); w.scale.set(view.zoom); }
    const stage = zoomStage(view.zoom);
    for (const t of trackNodes.values()) setTrackStage(t, stage);
    runScene?.update(view, stage);
    let visible = 0;
    for (const b of blocks) {
      b.node.visible = boxOnScreen(b.box, view, scene.levels[b.level]!, width, height, 8);
      if (b.detail) b.detail.visible = stage >= 1;
      if (b.node.visible) visible++;
    }
    stats.visibleBlocks = visible;
    const showCosts = stage >= 2 && shownLayers.terrainCost !== false;
    for (const c of costs) {
      const p = project(view, c.at, c.z);
      const on = showCosts && !entries.has(c.id) && p.x > -40 && p.x < width + 40 && p.y > -20 && p.y < height + 20;
      c.text.visible = on;
      if (on) c.text.position.set(Math.round(p.x), Math.round(p.y));
    }
    for (const n of names) {
      const p = project(view, n.at, n.z);
      const on = nameVisible({ zoom: view.zoom, nameZoom: theme.nameZoom, hovered: n.id === hover }) && p.x > -60 && p.x < width + 60 && p.y > -20 && p.y < height + 20;
      n.text.visible = on;
      if (on) n.text.position.set(Math.round(p.x), Math.round(p.y + theme.nameOffset * view.zoom));
    }
    for (const list of tokenObjs.values()) {
      for (const t of list) {
        const p = project(view, t.at, t.z);
        const on = p.x > -40 && p.x < width + 40 && p.y > -40 && p.y < height + 40;
        t.c.visible = on;
        if (!on) { t.sym.visible = false; continue; }
        t.c.position.set(p.x, p.y);
        t.c.scale.set(view.zoom);
        t.c.zIndex = p.y;
        const top = t.flat ? p.y : p.y - theme.camera.heightToken * Math.sin((view.pitch * Math.PI) / 180) * view.zoom;
        // A badge carries its abbreviation like a printed logo: it scales with the disc, from a readable size on.
        const disc = 2 * BADGE_FILL * theme.slotRadius * view.zoom;
        t.sym.visible = t.flat ? disc >= 9 : stage >= 2;
        // The symbol shrinks to fit the top of the token (never grows past its font size).
        t.sym.scale.set(t.flat ? Math.min((0.86 * disc) / t.symWidth, (0.62 * disc) / t.symHeight)
          : Math.min(1, (1.75 * theme.tokenRadius * view.zoom) / t.symWidth));
        t.sym.position.set(Math.round(p.x), Math.round(top));
      }
    }
    for (const list of marks.values()) {
      for (const m of list) {
        const p = project(view, m.at, m.z);
        const on = stage >= 2 && p.x > -40 && p.x < width + 40 && p.y > -20 && p.y < height + 20;
        m.text.visible = on;
        if (on) m.text.position.set(Math.round(p.x), Math.round(p.y));
      }
    }
    if (options.cache) {
      // One texture resolution per power of two of the zoom: re-rendered only when that changes.
      const res = Math.min(64, 2 ** Math.ceil(Math.log2(Math.max(1, view.zoom * dpr))));
      if (res !== cacheRes) {
        cacheRes = res;
        for (const b of blocks) { b.node.cacheAsTexture(false); b.node.cacheAsTexture({ resolution: res, antialias: true }); }
      }
    }
  }

  let frameReq = 0;
  let waiting: (() => void)[] = [];
  function render() {
    if (frameReq) return;
    frameReq = requestAnimationFrame(() => {
      frameReq = 0;
      const t = performance.now();
      applyView();
      app.renderer.render(app.stage);
      stats.frameMs = performance.now() - t;
      const w = waiting;
      waiting = [];
      w.forEach((f) => f());
    });
  }

  let autoFit = false;
  function setView(v: View) {
    view = clampPan(v, scene.bounds, vp());
    render();
  }

  /** A view the player chose (drag, pinch, wheel, keys): stops the automatic re-framing on resize. */
  function userView(v: View) { autoFit = false; setView(v); }

  let flight = 0;
  function animateTo(to: View) {
    cancelAnimationFrame(flight);
    autoFit = false;
    const ms = theme.motion.flyMs;
    if (reducedMotion(theme) || ms <= 0) { setView(to); return; }
    const from = view, start = performance.now(), size = vp();
    const step = () => {
      const t = Math.min(1, (performance.now() - start) / ms);
      view = between(from, to, t, size);
      render();
      if (t < 1) flight = requestAnimationFrame(step);
    };
    flight = requestAnimationFrame(step);
  }

  function fitView(animate = false) {
    const v = fit(scene.grid, view, vp());
    baseZoom = v.zoom;
    if (animate) animateTo(v);
    else setView(v);
    autoFit = true; // until the player moves the camera; a resize then re-frames the whole map (#333)
  }

  function hexCenter(id: string): { p: Vec; z: number } | null {
    const h = scene.grid.byId.get(id);
    return h ? { p: { x: h.x, y: h.y }, z: h.z } : null;
  }

  const DETAIL_ZOOM = (Z1_FROM + Z2_FROM) / 2;

  function flyTo(target: string): boolean {
    const c = hexCenter(target);
    if (c) {
      animateTo(centerOn(view, c.p, c.z, vp(), Math.min(maxZoom(baseZoom), Math.max(view.zoom, DETAIL_ZOOM))));
      return true;
    }
    const corp = state?.corporations.find((k) => k.id === target);
    let hexes = (corp?.tokens ?? []).filter((t) => t.used && t.hex).map((t) => t.hex!);
    if (hexes.length === 0) hexes = (geometry.homes ?? []).filter((h) => h.corporation === target).map((h) => h.hex);
    const pts = hexes.map(hexCenter).filter((x): x is { p: Vec; z: number } => !!x);
    if (pts.length === 0) return false;
    animateTo(frame(view, pts.map((x) => x.p), pts[0]!.z, vp(), Math.min(maxZoom(baseZoom), DETAIL_ZOOM)));
    return true;
  }

  /** Centre on the corporation's home station and zoom in to at least theme.camera.homeZoom (#415). False if it has no home hex. */
  function flyHome(corp: string): boolean {
    const hex = (geometry.homes ?? []).find((h) => h.corporation === corp)?.hex
      ?? state?.corporations.find((k) => k.id === corp)?.tokens.find((t) => t.used && t.hex)?.hex;
    const c = hex ? hexCenter(hex) : null;
    if (!c) return false;
    animateTo(centerOn(view, c.p, c.z, vp(), Math.min(maxZoom(baseZoom), Math.max(view.zoom, theme.camera.homeZoom))));
    return true;
  }

  // ---- input -------------------------------------------------------------------------------

  const pos = (e: { clientX: number; clientY: number }): Vec => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pickId = (p: Vec) => pick(scene.grid, view, p)?.id ?? null;
  const pointers = new Map<number, Vec>();
  let drag: { start: Vec; moved: boolean; touch: boolean } | null = null;
  let lastType = "mouse";
  let samples: Sample[] = [];
  let lastTap: { t: number; p: Vec } | null = null;

  function setHover(id: string | null) {
    if (id === hover) return;
    hover = id;
    drawHover();
    render();
    emit("hover", { hex: id });
  }

  // ---- selection list for ambiguous taps (#259): small DOM menu, every entry at least 44 px high.
  let picker: HTMLElement | null = null;
  function closePicker() { picker?.remove(); picker = null; }
  function openPicker(at: Vec, items: { label: string; run: () => void }[]) {
    closePicker();
    const box = el_("div", { class: "map-picker", role: "menu", "aria-label": txt("map.pick.title").text },
      ...items.map((it) => el_("button", { type: "button", role: "menuitem", onclick: (e: Event) => { e.stopPropagation(); closePicker(); it.run(); } }, it.label)));
    const st = box.style;
    st.cssText = "position:absolute;z-index:5;display:flex;flex-direction:column;min-width:9rem;background:var(--ui-panel);color:var(--ui-ink);border:1px solid var(--ui-accent);border-radius:var(--shape-radius,4px);box-shadow:var(--shape-shadow,none);touch-action:manipulation";
    box.querySelectorAll("button").forEach((b) => { b.style.cssText = "min-height:44px;min-width:44px;padding:0 0.9rem;text-align:left;background:none;border:0;border-bottom:1px solid var(--ui-faint);color:inherit;font:inherit"; });
    const { width, height } = vp();
    const rowH = 44, w = 160, hgt = items.length * rowH;
    st.left = `${Math.max(4, Math.min(at.x + 12, width - w - 4))}px`;
    st.top = `${Math.max(4, Math.min(at.y - hgt / 2, height - hgt - 4))}px`;
    el.append(box);
    picker = box;
  }

  /** A tap or click settled on hex id at screen point p: the "city" and "hex" events of the facade. */
  function activate(id: string, p: Vec, touch: boolean) {
    const h = scene.grid.byId.get(id)!;
    const w = unproject(view, p, h.z);
    const local = { x: w.x - h.x, y: w.y - h.y };
    const slots = slotsOf(id);
    const fire = (s: Slot | null) => {
      if (touch) setHover(id); // a tap selects and shows the info (nothing here needs a hover)
      if (s) emit("city", { hex: id, city: s.city, slot: s.slot });
      emit("hex", { hex: id });
    };
    const reach = (touch ? theme.hitTouchPx : theme.hitPx) / view.zoom;
    if (!touch) { fire(slotsNear(slots, local, Math.max(theme.slotRadius, reach))[0] ?? null); return; }
    const exact = slotsNear(slots, local, theme.slotRadius);
    const near = exact.length ? exact : slotsNear(slots, local, reach);
    if (near.length <= 1 || exact.length === 1) { fire(near[0] ?? null); return; }
    openPicker(p, near.map((s) => ({
      label: txt("map.pick.slot").text.replace("{city}", String(s.city + 1)).replace("{slot}", String(s.slot + 1)),
      run: () => fire(s),
    })));
  }

  function tap(p: Vec, touch: boolean) {
    const id = pickId(p);
    if (!touch) { if (id) activate(id, p, false); return; }
    if (!id) { setHover(null); return; }
    if (!hexIsFingerSized(view.zoom, theme.hitTouchPx)) {
      const near = hexesNear(scene.grid, view, p, theme.hitTouchPx);
      if (!near.includes(id)) near.unshift(id);
      if (near.length > 1) {
        openPicker(p, near.map((n) => ({ label: txt("map.pick.hex").text.replace("{hex}", n), run: () => activate(n, project(view, { x: scene.grid.byId.get(n)!.x, y: scene.grid.byId.get(n)!.y }, scene.grid.byId.get(n)!.z), true) })));
        return;
      }
    }
    activate(id, p, true);
  }

  const onDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (picker && !picker.contains(e.target as Node)) closePicker();
    lastType = e.pointerType;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic or already released pointer */ }
    const p = pos(e);
    pointers.set(e.pointerId, p);
    drag = pointers.size === 1 ? { start: p, moved: false, touch: e.pointerType !== "mouse" } : drag && { ...drag, moved: true };
    samples = [{ t: e.timeStamp, p }];
    cancelAnimationFrame(flight);
  };
  const onMove = (e: PointerEvent) => {
    const p = pos(e);
    const prev = pointers.get(e.pointerId);
    if (!prev) { if (e.pointerType === "mouse") setHover(pickId(p)); return; }
    if (pointers.size === 1 && drag) {
      if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > (drag.touch ? theme.dragTouchPx : theme.dragPx)) { drag.moved = true; closePicker(); }
      pointers.set(e.pointerId, p);
      if (drag.moved) { userView(panBy(view, p.x - prev.x, p.y - prev.y)); samples = pushSample(samples, { t: e.timeStamp, p }); }
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.entries()].map(([id, q]) => [id, q] as const);
      const other = (a![0] === e.pointerId ? b! : a!)[1];
      const mid0 = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 };
      const mid1 = { x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 };
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y), d1 = Math.hypot(p.x - other.x, p.y - other.y);
      pointers.set(e.pointerId, p);
      if (d0 > 0) userView(panBy(zoomAt(view, mid0, d1 / d0, baseZoom), mid1.x - mid0.x, mid1.y - mid0.y));
    }
  };
  /** Pan inertia after a touch drag: exponential decay, stopped by any new touch. */
  function glide(v: { x: number; y: number }) {
    if (reducedMotion(theme) || theme.motion.inertiaMs <= 0 || Math.hypot(v.x, v.y) < INERTIA_STOP * 4) return;
    let vel = v, last = performance.now();
    const step = () => {
      const now = performance.now(), dt = Math.min(64, now - last);
      last = now;
      const [d, next] = inertiaStep(vel, dt, theme.motion.inertiaMs);
      vel = next;
      userView(panBy(view, d.x, d.y));
      if (Math.hypot(vel.x, vel.y) > INERTIA_STOP) flight = requestAnimationFrame(step);
    };
    flight = requestAnimationFrame(step);
  }
  const onUp = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    const touch = e.pointerType !== "mouse";
    if (e.type === "pointerup" && drag && !drag.moved && pointers.size === 0) {
      const p = pos(e);
      const prevTap = lastTap;
      if (touch && prevTap && e.timeStamp - prevTap.t <= theme.motion.doubleTapMs && Math.hypot(p.x - prevTap.p.x, p.y - prevTap.p.y) <= theme.hitTouchPx) {
        // Double tap zooms in about the finger (the first tap already selected).
        lastTap = null;
        closePicker();
        animateTo(zoomAt(view, p, 2, baseZoom));
      } else {
        lastTap = touch ? { t: e.timeStamp, p } : null;
        tap(p, touch);
      }
    } else if (e.type === "pointerup" && drag?.moved && pointers.size === 0 && touch) {
      glide(releaseVelocity(samples, e.timeStamp));
    }
    if (pointers.size === 0) drag = null;
  };
  const onLeave = (e: PointerEvent) => { if (pointers.size === 0 && e.pointerType !== "touch" && e.pointerType !== "pen") setHover(null); };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const step = e.deltaMode === 1 ? 0.05 : e.deltaMode === 2 ? 1 : 0.0015;
    userView(zoomAt(view, pos(e), Math.exp(-e.deltaY * step), baseZoom));
  };
  const onDbl = (e: MouseEvent) => {
    if (lastType !== "mouse") return; // touch has its own double tap
    const id = pickId(pos(e));
    const c = id ? hexCenter(id) : null;
    if (c) animateTo(centerOn(view, c.p, c.z, vp()));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "0") { fitView(true); e.preventDefault(); }
    else if (e.key === "Home") {
      const cur = state?.meta.current;
      if (cur?.kind === "corporation" && flyTo(cur.id)) e.preventDefault();
    }
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("dblclick", onDbl);
  el.addEventListener("keydown", onKey);

  const onTheme = () => {
    const t = performance.now();
    theme = readTheme();
    view = { ...view, pitch: theme.camera.pitch, yaw: theme.camera.yaw };
    build();
    baseZoom = fit(scene.grid, view, vp()).zoom;
    setView(view);
    void rendered().then(() => { stats.themeMs = performance.now() - t; });
  };
  document.addEventListener(THEME_CHANGED, onTheme);

  let size = vp();
  const resize = new ResizeObserver(() => {
    const w = el.clientWidth, h = el.clientHeight;
    if (w < MIN_SIZE || h < MIN_SIZE || (w === size.width && h === size.height)) return;
    app.renderer.resize(w, h);
    view = panBy(view, (w - size.width) / 2, (h - size.height) / 2);
    size = vp();
    baseZoom = fit(scene.grid, view, size).zoom;
    if (autoFit) fitView(false);
    else setView(view);
  });
  resize.observe(el);

  function rendered(): Promise<void> {
    return new Promise((ok) => { waiting.push(ok); render(); });
  }

  // ---- first build -------------------------------------------------------------------------
  build();
  fitView();
  await rendered();
  stats.buildMs = performance.now() - t0;

  return {
    setState(game) {
      const t = performance.now();
      state = "state" in game ? game.state : game;
      entries = new Map(state.map.map((m) => [m.hex, m]));
      const next = signatures(state.map);
      const nextNodes = computeNodeSigs();
      const changed = [...new Set([...changedHexes(sigs, next), ...changedHexes(nodeSigs, nextNodes)])];
      sigs = next;
      nodeSigs = nextNodes;
      const tiled = tiledHexes();
      if (tiled.size !== scene.tiled.size || [...tiled].some(([id, c]) => scene.tiled.get(id) !== c)) {
        // The set of raised hexes changed: heights, levels and walls change with it.
        build();
        stats.stateHexes = geometry.hexes.length;
        setView(view);
      } else {
        changed.forEach(drawTile);
        stats.stateHexes = changed.length;
        if (run) drawRun();
      }
      render();
      void rendered().then(() => { stats.stateMs = performance.now() - t; });
    },
    setTargets(t) { targets = t; drawTargets(); drawHover(); render(); },
    setPreview(p) { preview = p; drawPreview(); render(); },
    setLayers(l) { shownLayers = { ...shownLayers, ...l }; render(); },
    showRoutes(r) { run = r; drawRun(); render(); },
    flyTo,
    flyHome,
    on(event, handler) {
      let set = handlers.get(event);
      if (!set) handlers.set(event, (set = new Set()));
      set.add(handler);
      return () => set!.delete(handler);
    },
    fit: fitView,
    get view() { return view; },
    get scene() { return scene; },
    layer: (name) => layers[name],
    hexOnScreen(id) {
      const h = hexCenter(id);
      return h ? project(view, h.p, h.z) : null;
    },
    rendered,
    stats: () => ({ ...stats }),
    destroy() {
      cancelAnimationFrame(frameReq);
      cancelAnimationFrame(flight);
      resize.disconnect();
      document.removeEventListener(THEME_CHANGED, onTheme);
      el.removeEventListener("keydown", onKey);
      closePicker();
      clearLayers();
      app.destroy(true, { children: true });
    },
  };
}
