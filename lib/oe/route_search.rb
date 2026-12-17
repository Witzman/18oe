# frozen_string_literal: true

require 'engine'
require 'engine/auto_router'

module Oe
  # Route candidates and a greedy combination on top of the core Engine::AutoRouter#path (its route combiner
  # is a JavaScript class in `%x{...}`, Opal-only, and is never called under MRI).
  class RouteSearch
    # The path walk is cut after this many callbacks, not after a number of seconds (#590): what it finds must not
    # depend on how fast the machine is. About 80 microseconds per callback, so a cut search takes about 30 s at most; the walks measured so far need up to 120_000.
    WALK_LIMIT = 400_000

    # Fast mode for bot games (#657, OE_BOT_FAST=1): a bot game wants many situations quickly, not the best route. The
    # walk is cut much earlier, and RoutePicker reuses a corporation's last routes while its trains stay the same.
    FAST_WALK_LIMIT = 40_000
    FAST_PATH_TIMEOUT = 3

    def self.fast?
      ENV['OE_BOT_FAST'] == '1'
    end

    def initialize(game, flash = nil)
      @game = game
      @flash = flash
    end

    # Oe extension: the candidate routes per train of `corporation`, searched as the RoutePicker does.
    def train_routes(corporation)
      path(@game.route_trains(corporation).sort_by(&:price), corporation).first
    end

    # Oe extension (the RoutePicker's combination, moved here for #512): per train in the order of
    # `train_routes` (a hash or [train, candidates] pairs), the best candidate that fits the routes chosen so
    # far (greedy; AutoRouter's combiner is Opal-only). `chosen` holds routes already fixed; their trains pick
    # nothing more. The routes come back settled.
    def pick(train_routes, chosen = [])
      chosen = chosen.dup
      train_routes.each do |train, candidates|
        next if chosen.any? { |route| route.train == train }

        route = candidates.find { |candidate| compatible?(chosen, candidate) }
        chosen << route if route
      end
      settle(chosen)
      chosen
    end

    # Every set of two or more of `candidates`, one per multiset of train names, smallest first.
    def combinations(candidates)
      sorted = candidates.sort_by { |t| [t.name, t.id] }
      (2..sorted.size).flat_map { |n| sorted.combination(n).to_a }.uniq { |trains| trains.map(&:name) }
    end

    # Each route validates itself against the other chosen routes, so the
    # shared `routes` list must be the final one before the action is built.
    def settle(chosen)
      chosen.each do |route|
        route.clear_cache!(only_routes: true)
        route.routes = chosen
      end
    end

    def compatible?(chosen, candidate)
      trial = chosen + [candidate]
      trial.each { |r| r.routes = trial }
      real_revenue(trial) >= 0 && candidate.revenue.positive?
    rescue Engine::GameError
      false
    ensure
      settle(chosen)
    end

    def real_revenue(routes)
      routes.each do |route|
        route.clear_cache!(only_routes: true)
        route.routes = routes
        route.revenue
      end
      @game.routes_revenue(routes)
    rescue Engine::GameError
      -1
    end

    # The candidate routes per train: the core AutoRouter's own path search (#563: no copy of it any more;
    # Chris' graph walk hands the sea crossings as chains, so 18OE needs no extra pass). Returns
    # [train_routes, timed_out] like AutoRouter#path. Only its combiner is Opal-only, hence `pick` above.
    def path(trains, corporation, **opts)
      limits = self.class.fast? ? { walk_limit: FAST_WALK_LIMIT, path_timeout: FAST_PATH_TIMEOUT } : { walk_limit: WALK_LIMIT }
      opts = limits.merge(opts.slice(:routes, :route_limit, :walk_limit))
      Engine::AutoRouter.new(@game, @flash).path(trains, corporation, **opts)
    end
  end
end
