// Cities, towns, double towns and revenue in the lines style (workshop #667): sizes of the tile set of 18xx.games
// (city.rb, town_rect.rb, double_town_dot.rb, single_revenue.rb; hex radius 100 = one side length).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Container } from "pixi.js";
import { drawNodes, drawRevenueCircle, LINES, revenueRadius } from "../render/layers/nodes.ts";
import { renderTheme } from "../render/theme.ts";
import { hexFrame, tileGeometry, type TileParts } from "../render/track-axes.ts";
import { themeById } from "../themes/index.ts";

const brett = themeById("brett");
const frame = hexFrame([[0, Math.sqrt(3)], [1.5, Math.sqrt(3) / 2], [1.5, -Math.sqrt(3) / 2], [0, -Math.sqrt(3)], [-1.5, -Math.sqrt(3) / 2], [-1.5, Math.sqrt(3) / 2]]);

test("lines style uses the 18xx slot radius, so tokens grow with it", () => {
  assert.equal(renderTheme({ theme: brett, tileStyle: "full", trackStyle: "lines" }).slotRadius, LINES.slotRadius);
  assert.equal(LINES.slotRadius, 0.25);
  assert.equal(renderTheme({ theme: brett, tileStyle: "full", trackStyle: "rails" }).slotRadius, brett.shape.slotRadius);
});

test("revenue circle grows from 100", () => {
  assert.equal(revenueRadius(90), 0.15);
  assert.equal(revenueRadius(100), 0.17);
});

const labels = (c: Container): string[] => c.children.map((x) => x.label);

test("lines style draws a double town as one pill, not as bars on the track", () => {
  const parts: TileParts = { double_towns: [{ node: 0, axis: 0 }], paths: [{ a: { edge: 0 }, b: { node: 0 } }, { a: { edge: 3 }, b: { node: 0 } }] };
  const geom = tileGeometry(parts, 0, frame);
  const input = { parts, nodes: geom.nodes, axes: geom.axes, frame, origin: { x: 0, y: 0 } };
  assert.ok(labels(drawNodes(input, renderTheme({ theme: brett, tileStyle: "full", trackStyle: "lines" }))).includes("double-town"));
  assert.ok(!labels(drawNodes(input, renderTheme({ theme: brett, tileStyle: "full", trackStyle: "rails" }))).includes("double-town"));
});

test("a revenue in the lines style is a white circle of the 18xx size, at the given spot", () => {
  const theme = renderTheme({ theme: brett, tileStyle: "full", trackStyle: "lines" });
  const c = drawRevenueCircle(120, { x: 2, y: 3 }, theme);
  const b = c.children[0]!.getLocalBounds();
  assert.ok(Math.abs((b.maxX - b.minX) / 2 - (0.17 + LINES.cityEdge / 2)) < 1e-6);
  assert.ok(Math.abs((b.minX + b.maxX) / 2 - 2) < 1e-6 && Math.abs((b.minY + b.maxY) / 2 - 3) < 1e-6);
});

test("lines style draws a single town as a pill with one dot, not as a bar", () => {
  const parts: TileParts = { towns: [{ node: 0 }], paths: [{ a: { edge: 0 }, b: { node: 0 } }, { a: { edge: 3 }, b: { node: 0 } }] };
  const geom = tileGeometry(parts, 0, frame);
  const input = { parts, nodes: geom.nodes, axes: geom.axes, frame, origin: { x: 0, y: 0 } };
  assert.ok(labels(drawNodes(input, renderTheme({ theme: brett, tileStyle: "full", trackStyle: "lines" }))).includes("town"));
  assert.ok(!labels(drawNodes(input, renderTheme({ theme: brett, tileStyle: "full", trackStyle: "rails" }))).includes("town"));
});
