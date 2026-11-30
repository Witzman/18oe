# frozen_string_literal: true

# engine/patches/0012: RB 12, "An Orient Express run may not consist entirely of sea crossings. Some land based track in
# addition to the start and end cities must be utilized on the route." Upstream's orient_express_run? asks only for the
# two end hexes.

require_relative '../../engine/engine_helper'
require_relative '../../engine/g_18_oe/helpers'

describe 'G18OE Orient Express run only over the sea (RB 12)' do
  include G18OESpecHelpers

  let(:game) { new_game }
  let(:major) { start_major!(game, 'LNWR', game.players[0]) }
  let(:train) { with_trains!(game, major, '2+2').first }

  def city_at(hex_id) = game.hex_by_id(hex_id).tile.cities.first

  before do
    lay_tile!(game, 'X33', '5', rotation: 4)
    lay_tile!(game, 'X35', '3', rotation: 0)
    game.graph.clear
  end

  it 'does not count London over the sea to Constantinople as an Orient Express run' do
    route = Engine::Route.new(game, game.phase, train)
    [city_at('M28'), city_at('AA82')].each { |stop| route.touch_node(stop) }
    route.routes = [route]

    expect(route.visited_stops.map { |stop| stop.hex.id }).to include('M28', 'AA82')
    expect(game.orient_express_run?(route)).to be(false)
  end
end
