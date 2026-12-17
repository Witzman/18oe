# frozen_string_literal: true

require_relative "../../engine/engine_helper"
require_relative "../../engine/g_18_oe/helpers"

# EXTENSION, red until engine/patches/0026 exists (#658): Step::Track#auto_actions asks available_hex for every key of
# connected_hexes. A path to the map edge leaves a nil key there (Graph#compute stores the missing neighbour), and
# brandt_blocked? raised NoMethodError on nil.assigned? while the live action was processed (strategy-3p-1, action 3576).
# Patch: the nil key is dropped (`keys.compact`).
describe "G18OE Track auto pass with an off-board connected hexes entry (extension)" do
  include G18OESpecHelpers

  let(:game) { new_game }

  it "passes Track when no hex is available, ignoring a nil entry of the connected hexes" do
    corp = operating_regional!(game, "LNWR", game.players.first, trains: ["2+2"], par: 90)
    step = operate_as!(operating_round_for!(game), corp).steps.find { |s| s.is_a?(Engine::Game::G18OE::Step::Track) }
    allow(step).to receive(:actions).with(corp).and_return(%w[lay_tile pass])
    allow(step).to receive(:remaining_tile_points).with(corp).and_return(0)
    allow(game).to receive(:track_token_placeable?).and_return(false)
    allow(game.graph_for_entity(corp)).to receive(:connected_hexes).with(corp).and_return({ nil => [3] })

    expect(step.auto_actions(corp)).to match([an_instance_of(Engine::Action::Pass)])
  end
end
