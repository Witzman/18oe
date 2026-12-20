# frozen_string_literal: true

# Input of web/map-background.ts (#671): the /map geometry plus each hex's position in the 18xx.games map view
# (View::Game::Hex.coordinates: engine x/y, the smallest x/y of the hexes on the axes).   bin/map-background
$LOAD_PATH.unshift(File.expand_path("../lib", __dir__))
require "json"
require "oe/map_data"

game = Engine::Game::G18OE::Game.new(%w[a b c], id: 1, seed: 1)
axes = game.hexes.reject(&:ignore_for_axes)
puts JSON.generate(
  geometry: Oe::MapData.build,
  engine: {
    layout: game.layout,
    min: [axes.map(&:x).min, axes.map(&:y).min],
    hexes: game.hexes.to_h { |h| [h.id, [h.x, h.y]] },
  }
)
