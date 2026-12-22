# frozen_string_literal: true

# engine/patches/0024 (#587): SeaConnectivity#reduced_costs picks the next node from a priority queue instead of scanning
# every tentative cost for the lowest one. The scan made each build quadratic in the number of states, and a Track step
# builds one SeaConnectivity per trial tile lay (Graph#clear drops it): 4-12 s per enumeration from phase 3. Same result.

require 'benchmark'
require_relative '../../engine/engine_helper'

describe 'SeaConnectivity#reduced_costs priority queue' do
  let(:klass) { Engine::Game::G18OE::SeaConnectivity }
  let(:game) { double('game', port_authority_reduction: 2) }

  # The method as it was before the patch (the linear scan), the oracle for the result.
  def scan_costs(edges, seas, reduction, starts)
    initial = Array.new(seas.size, reduction)
    best = { initial => starts.to_h { |node| [node, 0] } }
    settled = Hash.new { |hash, allowances| hash[allowances] = {} }
    loop do
      allowances = node = lowest = nil
      best.each do |available, costs|
        costs.each do |key, cost|
          next if settled[available][key] || (lowest && cost >= lowest)

          allowances = available
          node = key
          lowest = cost
        end
      end
      break unless node

      settled[allowances][node] = true
      edges[node].each do |other, weight, sea, ferry|
        sea_index = seas.index(sea)
        available = sea_index ? allowances[sea_index] : 0
        steps = if available.zero?
                  [[weight, 0]]
                elsif ferry
                  (0..[available, weight].min).map { |spent| [weight - spent, spent] }
                else
                  [[weight, 0], [0, 1]]
                end
        steps.each do |step_weight, spent|
          remaining = allowances
          if spent.positive?
            remaining = allowances.dup
            remaining[sea_index] -= spent
          end
          candidate = lowest + step_weight
          costs = (best[remaining] ||= {})
          known = costs[other]
          costs[other] = candidate if !settled[remaining][other] && (known.nil? || candidate < known)
        end
      end
    end
    best.values.each_with_object({}) do |costs, result|
      costs.each { |key, cost| result[key] = cost if !result.key?(key) || cost < result[key] }
    end
  end

  def connectivity(edges, seas)
    sc = klass.allocate
    sc.instance_variable_set(:@game, game)
    sc.instance_variable_set(:@edges, edges)
    sc.instance_variable_set(:@reduced_seas, seas)
    sc
  end

  # Costs per node over all remaining allowances, starting at zero.
  def reduced_costs(sea_connectivity, allowances, starts)
    best = sea_connectivity.send(:reduced_costs, { allowances => starts.to_h { |node| [node, 0] } })
    sea_connectivity.send(:lowest_costs, [best])
  end

  def random_edges(rng, size, seas)
    edges = Hash.new { |hash, key| hash[key] = [] }
    (size * 3).times do
      a = rng.rand(size)
      b = rng.rand(size)
      sea = [nil, *seas].sample(random: rng)
      weight = rng.rand(0..4)
      ferry = rng.rand(3).zero? ? true : nil
      edges[a] << [b, weight, sea, ferry]
      edges[b] << [a, weight, sea, ferry]
    end
    edges
  end

  it 'returns the costs of the linear scan on random graphs with port authority reductions' do
    5.times do |seed|
      rng = Random.new(seed)
      seas = %i[north south][0, 1 + (seed % 2)]
      edges = random_edges(rng, 40, seas)
      starts = [0, 7]

      expected = scan_costs(edges, seas, 2, starts)
      actual = reduced_costs(connectivity(edges, seas), Array.new(seas.size, 2), starts)

      expect(actual).to eq(expected), "seed #{seed}"
      expect(expected.size).to be > 5
    end
  end

  it 'does not scan every state per step: a 1500-node chain is built well under a second' do
    edges = Hash.new { |hash, key| hash[key] = [] }
    1499.times do |i|
      edges[i] << [i + 1, 1, :north, nil]
      edges[i + 1] << [i, 1, :north, nil]
    end

    costs = nil
    seconds = Benchmark.realtime { costs = reduced_costs(connectivity(edges, [:north]), [2], [0]) }

    expect(costs[1499]).to eq(1497)
    expect(seconds).to be < 1.0
  end
end

# engine/patches/0025 (#600): SeaConnectivity#shortest_costs (no port authority reductions) took the next node from a
# priority queue too: it rebuilt and scanned the key list of every tentative cost per step, quadratic in the nodes.
describe 'SeaConnectivity#shortest_costs priority queue' do
  let(:klass) { Engine::Game::G18OE::SeaConnectivity }

  def scan_shortest(edges, starts)
    costs = starts.dup
    settled = {}
    while (node = costs.keys.reject { |key| settled[key] }.min_by { |key| costs[key] })
      settled[node] = true
      edges[node].each do |other, weight|
        candidate = costs[node] + weight
        costs[other] = candidate if !settled[other] && (!costs.key?(other) || candidate < costs[other])
      end
    end
    costs
  end

  def connectivity(edges)
    klass.allocate.tap { |sc| sc.instance_variable_set(:@edges, edges) }
  end

  it 'returns the costs of the linear scan on random graphs' do
    5.times do |seed|
      rng = Random.new(seed)
      edges = Hash.new { |hash, key| hash[key] = [] }
      120.times do
        a = rng.rand(40)
        b = rng.rand(40)
        weight = rng.rand(0..4)
        edges[a] << [b, weight, nil, nil]
        edges[b] << [a, weight, nil, nil]
      end

      expect(connectivity(edges).send(:shortest_costs, { 0 => 0, 7 => 3 })).to eq(scan_shortest(edges, { 0 => 0, 7 => 3 })), "seed #{seed}"
    end
  end

  it 'builds a 90x90 grid well under a second' do
    edges = Hash.new { |hash, key| hash[key] = [] }
    90.times do |x|
      90.times do |y|
        edges[[x, y]] << [[x + 1, y], 1, nil, nil] if x < 89
        edges[[x + 1, y]] << [[x, y], 1, nil, nil] if x < 89
        edges[[x, y]] << [[x, y + 1], 1, nil, nil] if y < 89
        edges[[x, y + 1]] << [[x, y], 1, nil, nil] if y < 89
      end
    end

    costs = nil
    seconds = Benchmark.realtime { costs = connectivity(edges).send(:shortest_costs, { [0, 0] => 0 }) }

    expect(costs[[89, 89]]).to eq(178)
    expect(seconds).to be < 1.0
  end
end
