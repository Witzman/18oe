# frozen_string_literal: true

# Upstream since pin f64cec97f (was our own engine patch, #632): upstream 391d028d3 asks every ferry leg for its sea (SeaRoutes#assigned_sea_pool_need),
# so that a port authority can discount it. A ferry over track is a FerryLeg and has one; a pathless ferry
# (Edinburgh-Bergen) is a SeaCrossing of kind :ferry and had none: NoMethodError as soon as the railroad holds any port
# authority and a route (or the auto-router's walk) takes that ferry.

require_relative "../../engine/engine_helper"
require_relative "../../engine/g_18_oe/helpers"

describe "A pathless ferry and the port authorities (§11.3.8)" do
  include G18OESpecHelpers

  let(:game) { new_game }
  let(:corp) { game.corporation_by_id("DSJ") }
  let(:train) do
    found = game.trains.find { |t| t.name == "2+2" && !t.owner.is_a?(Engine::Corporation) }
    game.buy_train(corp, found, :free)
    found
  end

  def city(hex_id) = game.hex_by_id(hex_id).tile.cities.first

  def edinburgh_bergen
    route = Engine::Route.new(game, game.phase, train, routes: [])
    route.routes = [route]
    route.connection_data << route.segment(route.select(city("B41"), city("G26")).first, left: city("B41"))
    route
  end

  def buy_pa!(sea)
    fund!(game, corp, 125)
    game.buy_port_authority!(corp, sea)
  end

  it "is discounted by a port authority of its sea" do
    buy_pa!(:north_sea)
    route = edinburgh_bergen

    expect(game.sea_distance(route)).to eq(0)
    expect { game.check_distance(route, route.visited_stops) }.not_to raise_error
  end

  it "is not discounted by a port authority of the other sea" do
    buy_pa!(:mediterranean)

    route = edinburgh_bergen

    expect(game.sea_distance(route)).to eq(1)
    expect { game.check_distance(route, route.visited_stops) }.to raise_error(Engine::RouteTooLong)
  end
end
