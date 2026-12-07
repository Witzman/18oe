# frozen_string_literal: true

require_relative "../engine/engine_helper"
require_relative "../engine/g_18_oe/helpers"
require "oe/legal_actions"

# #638: one route search per position. The bot runner asks for the legal actions to find the acting seat, again to
# choose, and the view asks once more; each search took up to 19 s late in a game.
RSpec.describe Oe::LegalActions::RoutePicker, "memo (#638)" do
  include G18OESpecHelpers

  let(:game) { new_game }
  let(:corporation) { start_major!(game, "LNWR", game.players[0]) }
  let(:searches) { [] }

  before do
    allow_any_instance_of(Oe::RouteSearch).to receive(:train_routes) do
      searches << true
      {}
    end
  end

  def pick
    described_class.new(game, corporation).call
  end

  it "searches once for the same position" do
    first = pick
    expect(pick).to eq(first)
    expect(searches.size).to eq(1)
  end

  it "searches again when the corporation's trains change" do
    pick
    with_trains!(game, corporation, "2+2")
    pick
    expect(searches.size).to eq(2)
  end

  it "searches again after an action" do
    pick
    allow(game).to receive(:raw_actions).and_return([:one])
    pick
    expect(searches.size).to eq(2)
  end
end
