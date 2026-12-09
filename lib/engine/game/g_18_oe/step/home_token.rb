# frozen_string_literal: true

require_relative '../../../step/home_token'

module Engine
  module Game
    module G18OE
      module Step
        class HomeToken < Engine::Step::HomeToken
          def process_place_token(action)
            check_right_of_way_home!(action) unless @game.loading
            minor = action.entity.type == :minor
            hex = action.city.hex
            if minor
              region = @game.region_for_hex(hex)

              raise GameError, "Region #{region} is not available" unless @game.region_available?(region)

              token.price = @game.home_token_cost(action.entity, region)
              top_up_home_token!(action.entity, token.price)
              @game.claim_region!(action.entity, region)
            end

            super

            return unless minor

            @game.fulfill_patronage!(action.entity, hex, lowest: true)
          end

          # Whether `city` may take the home station: no position of its hex connects without Right-of-Way while it does
          # not. Asked as well by whoever lists the legal positions.
          def pass_city_ok?(entity, city)
            corporation = token.corporation
            cities = city.hex.tile.cities
            return true unless available_hex(entity, city.hex)
            return true if token != corporation.tokens.first || cities.size < 2

            @game.right_of_way_home_cities(corporation, cities, right_of_way_points(corporation), cash: corporation.cash)
                 .include?(city)
          end

          private

          def check_right_of_way_home!(action)
            return if pass_city_ok?(action.entity, action.city)

            raise GameError, "#{token.corporation.name} must choose a home station that connects without Right-of-Way"
          end

          def right_of_way_points(corporation)
            points = @game.tile_point_budget(corporation)
            return points if !@round.respond_to?(:tile_points_used) || @round.current_operator != corporation

            points - @round.tile_points_used
          end

          private

          # RB 9.1 (#369): the owning player pays what the minor's treasury lacks for its home token.
          def top_up_home_token!(minor, price)
            missing = price - minor.cash
            return unless missing.positive?

            owner = minor.owner
            owner.spend(missing, minor)
            @game.log << "#{owner.name} tops up #{@game.format_currency(missing)} for #{minor.name}'s home token"
          end
        end
      end
    end
  end
end
