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

# #657: fast mode for bot games reuses a corporation's last routes while its trains stay the same.
RSpec.describe Oe::LegalActions::RoutePicker, "reuse in fast mode (#657)" do
  include G18OESpecHelpers

  let(:game) { new_game }
  let(:corporation) { start_major!(game, "LNWR", game.players[0]) }
  let(:picker) { described_class.new(game, corporation) }
  let(:router) { Oe::RouteSearch.new(game) }
  let(:stored) { [{ "train" => "2+2-0", "connections" => [%w[A1 A2]], "hexes" => %w[A1 A2] }] }

  def store(train_ids)
    game.instance_variable_set(:@oe_route_last, { corporation.id => [train_ids, stored] })
  end

  it "is off unless OE_BOT_FAST=1" do
    expect(Oe::RouteSearch.fast?).to be(false)
  end

  it "reuses nothing when no routes were stored" do
    expect(picker.send(:reuse, router)).to be_nil
  end

  it "reuses nothing when the corporation's trains differ from the stored ones" do
    with_trains!(game, corporation, "2+2")
    store(["another-train"])
    expect(picker.send(:reuse, router)).to be_nil
  end

  it "searches afresh when the stored routes are not accepted any more" do
    with_trains!(game, corporation, "2+2")
    store(game.route_trains(corporation).map(&:id).sort)
    expect(picker.send(:reuse, router)).to be_nil
  end

  it "stores nothing for a position without routes" do
    picker.send(:remember, [])
    expect(game.instance_variable_get(:@oe_route_last)).to be_nil
  end
end
