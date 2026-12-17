# frozen_string_literal: true

require_relative "../engine/engine_helper"
require_relative "../engine/g_18_oe/helpers"
require "oe/strategy_player"

# #657: the strategy bids the minimum, but never above the company's face value while it may pass.
RSpec.describe Oe::StrategyPlayer, "bids (#657)" do
  include G18OESpecHelpers

  let(:player) { described_class.new(new_game, rng: Random.new(1)) }

  def bid(price, value)
    instance_double(Engine::Action::Bid, price: price, company: instance_double(Engine::Company, value: value))
  end

  it "takes the cheapest bid within the face value" do
    cheap = bid(20, 100)
    expect(player.send(:pick_bid, [bid(120, 100), cheap], {})).to eq(cheap)
  end

  it "passes instead of bidding above the face value" do
    expect(player.send(:pick_bid, [bid(120, 100)], { "Pass" => [:pass] })).to be_nil
  end

  it "bids the cheapest anyway when passing is not offered" do
    over = bid(120, 100)
    expect(player.send(:pick_bid, [over, bid(130, 100)], {})).to eq(over)
  end
end
