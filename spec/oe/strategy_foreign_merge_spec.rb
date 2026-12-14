# frozen_string_literal: true

require_relative "../engine/engine_helper"
require_relative "../engine/g_18_oe/helpers"
require "oe/strategy_player"

# #649: a Choose naming a major is not always a merger. In an operating round it converts the major into a national
# (§11.3.9), and the engine only answers merger questions in the rounds that offer mergers.
RSpec.describe "Strategy player telling mergers from other choices (#649)" do
  include G18OESpecHelpers

  let(:game) { new_game }
  let!(:lnwr) { start_major!(game, "LNWR", game.players[0]) }

  it "does not take the national conversion in an operating round for a merger" do
    at_phase!(game, "4")
    operating_round_for!(game, 1)
    action = Engine::Action::Choose.new(game.players[0], choice: "LNWR")

    expect(Oe::StrategyPlayer.foreign_merge?(game, action)).to be(false)
  end

  it "still takes a merger into another player's major without an own minor for a foreign one" do
    at_phase!(game, "4")
    stock_round!(game)
    action = Engine::Action::Choose.new(game.players[1], choice: "LNWR")

    expect(Oe::StrategyPlayer.foreign_merge?(game, action)).to be(true)
  end
end
