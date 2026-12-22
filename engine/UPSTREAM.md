# Upstream: tobymao/18xx

`lib/engine.rb` and `lib/engine/` are extracted from the open-source 18xx
engine.

- Source: https://github.com/tobymao/18xx
- Commit: the one in `engine/PIN` (upstream master with Chris' 18OE state, `crericha`, maintainer; moved only by a pull request, see `notes/traps/engine-sync.md` in the workshop). The nightly workflow `engine-upstream-watch` keeps one issue open while upstream is ahead on core or 18OE paths.
- Imported paths: `lib/engine.rb`, `lib/engine/`. Nothing else from the
  upstream `lib/` (assets, auth, mail, ...) is needed to load or run the
  18OE game.

## How this tree is made (#564, #563)

`lib/engine.rb` and `lib/engine/` are **generated, never edited by hand**:

    bin/engine-sync <sha> [--upstream <local clone>]   upstream@sha, minus foreign titles,
                                                       plus engine/local/*.patch, then engine/patches/*.patch
    bin/engine-check                                   offline: every file matches engine/MANIFEST (CI, `changes` job)

- This file is engine/UPSTREAM.md (outside the generated tree, so a sync never wipes it).
- `engine/PIN`: the upstream commit. `engine/MANIFEST`: sha256 of every file of the tree.
- `engine/local/`: load paths only (the `require_all` replacements below); never goes upstream.
- `engine/patches/`: rules and features 18xx lacks and we already have, one patch each, later one upstream PR each.
- Order of a sync: upstream@pin, minus foreign titles, `engine/local/*.patch` (load paths, MRI-only fixes), then
  `engine/patches/*.patch` in file name order. Each patch needs its own spec in `spec/oe/extensions/` (red without it) and
  is shaped like a later upstream pull request (existing ability classes, step/round hooks, game mixins; CLAUDE.md
  rules 11 and 32). No pull request, issue or comment goes to upstream until the owner says so.
- Known deviations of Chris' specs (`spec/engine/upstream`) caused by a patch are listed at the end of this file.
- The wrapper, the bots and the web UI live outside the generated tree (`lib/oe`, `app.rb`, `web/`) and use the engine
  only through its normal interface.

## Removed

- All other game titles: every `lib/engine/game/g_*` directory (and its
  `g_*.rb` stub, where upstream still has one) except `g_18_oe/` and
  the 18OE scenario variants `g_18_oe_*/` (UK-France, France-Prussia, ..., kept unmodified because
  the upstream 18OE specs exercise them). Nothing in `g_18_oe/` or the kept core
  files references another title.
- Kept unchanged: the whole core (`round/`, `step/`, `ability/`, `part/`,
  `action/`, `config/`, `helper/`, ...) and the shared top-level files of
  `lib/engine/game/` (`base.rb`, `meta.rb`, shared mixins).

## Modified relative to upstream

Only the loading of code changed; the `RUBY_ENGINE == 'opal'` branches are
left as they were.

- `lib/engine.rb`: `require 'require_all'` / `require_rel 'engine/game'`
  replaced by explicit `Dir[...].sort` requires of `engine/game/*.rb` and the
  `engine/game/g_18_oe/**` and `engine/game/g_18_oe_*/**` trees (title registry code is unchanged).
- `lib/engine/abilities.rb`: `require_rel 'ability'` replaced by sorted Dir require.
- `lib/engine/tile.rb`: `require_rel 'part'` replaced by sorted Dir require.
- `lib/engine/round/base.rb`: `require_rel '../step'` replaced by sorted Dir require.
- `lib/engine/game/base.rb`: `require_rel` of `../action`, `../round`, `../step`
  replaced by sorted Dir requires (`require 'json'` kept).

All other files are byte-identical to upstream at the commit above. Reason for
all five: the `require_all` gem is not a dependency of this project.

## Patches in `engine/patches/` (stand 2026-12-22, pin 49d2e9320)

None of them is in upstream master. `0005-wien-pays-wcf-token` was replaced by upstream dd0b77150 (WS is the acting
entity on the ferry placeholder) and `0026-track-auto-actions-nil-hex` by upstream aab7be04f (`Graph` no longer stores
a missing neighbour), both dropped with pin 388971054. Pin 49d2e9320 replaces none of the four below; `0024` and `0025`
were rewritten for the split of `SeaConnectivity` into cost layers (`cost_layers`, `costs_from`: the search now starts
from given costs, upstream 90a5727db and 49d2e9320).

- **Bots only, never upstream** (the 18xx engine has no bots; owner decision 2026-12-17). They exist because our bot and
  playtest games hit hangs or non-reproducible results, not because of a rule:
  - `0011-game-over-player-ids`: the game-over log looks the player up with `id.to_i`; our player ids are not numeric
    (18xx.games ids are), so the log would name nil. Only our id format.
  - `0019-auto-router-walk-limit`: `AutoRouter#path` takes `walk_limit`, a callback count instead of the wall clock
    `path_timeout`, so routes found do not depend on machine speed. Only `lib/oe/route_search.rb` passes it.
  - `0024-sea-connectivity-queue`, `0025-sea-shortest-queue`: priority queue in `SeaConnectivity` (the track
    enumeration of the bots probes over 200 tile lays per action, 11 s down to 0.55 s). A human lays one tile.

A bots-only patch is dropped when the bot layer no longer needs it, or kept for as long as it does. Not checked: whether
the queue patches would be noticeable for a human in the browser.

## License

The upstream `LICENSE` file, verbatim:

```
PLEASE NOTE:
The MIT License applies to the Software implementing the game platform on the website 18xx.Games.
All specific game titles appearing within the Software are published on such website
with permission from their respective designers and/or publishers.
The MIT License does not apply to any rights associated with such game titles.

MIT License

Copyright (c) 2021 Tobias Mao

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Known deviations of upstream specs (spec/engine/upstream)

None at the pin in `engine/PIN`.
