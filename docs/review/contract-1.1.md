# 1.1.0 contract (logic ↔ UI)

Two builders work in parallel on separate files. This file is the interface between them. Don't change it
without saying so in your report.

## Features
1. **Queen's reply to your move.** When Queen's move differs from the move played, the card offers
   "See Queen's reply to 14…Nf6". It asks for Queen's move in the position *after* the played move, so the user
   sees why their move fails without Queen pretending to judge it.
2. **Guess first.** While Queen is thinking on a best-move or reply ask, the panel offers "What would you play?",
   a small text field. The guess is checked against the legal moves and locked when the answer arrives. The card
   then says whether Queen agrees. Guesses never leave the device and are not stored.
3. **Mini board.** The card shows a small board of the asked position, with Queen's move highlighted.
   Hovering or focusing a move in the main line shows the position after that move, with its from and to
   squares marked. There are no piece images: use Unicode glyphs or inline SVG drawn in code.
4. **Quota rescue.**
   - **Quota:** the error's action opens Settings at the token section, where a three-step guide sits. When a
     valid token is saved, the tab that hit the quota re-asks automatically, through `ask()`, so a moved board
     still sends nothing.
   - **Asleep, the last error after any backup:** the panel counts down "Trying again in 30 s" and offers "Try now"
     and "Cancel". It retries automatically at most twice per ask, then falls back to the plain Try again button.
5. **Glossary.** Chess terms in Queen's text, both the card and the full answer, get a dotted underline, and
   hover or focus shows a one-line plain definition. SAN moves get a plain-words tooltip, for example
   "Nxe5: knight takes on e5". This is on by default and can be switched off in Settings.

## Logic (Opus): content/chess.js, background.js, test/unit.js, test/worker.js, docs/threat-model.md
- `AQChess.legalMoves(fen) → string[]`: every legal SAN in that position, with `+` and `#` marks, disambiguated
  as python-chess does. Returns `[]` for an invalid FEN. Pure, with no DOM.
- `AQChess.matchGuess(fen, text) → string | null`: lenient parsing of user input to one legal SAN. Accepts any
  case where it isn't ambiguous (`nf3` → `Nf3`, but `b4` stays a pawn move), `0-0`/`o-o`, missing or extra
  `x`, `+`, `#`, `=`, `!`/`?`, and UCI (`g1f3`, `e7e8q`). Returns null if the text isn't exactly one legal move.
- `AQChess.line(rootFen, sans) → [{ san, fen, from, to }]` for the longest legal prefix of `sans`, which may be
  `[]`. `fen` is the position after the move. `from` and `to` are squares such as `"g1"`. For castling, they are
  the king's from and to squares.
- **Reply ask.** The port message is
  `{ type: "ask", mode: "reply", fen, moves, played, fresh?, prefer? }`. Here `fen` and `moves` describe the
  position *before* `played`, exactly as in an explain ask, and `played` is the user's move in SAN.
  - The background validates `played` with `replay`, then asks Queen the best move for
    `fen' = replay(fen, [played])` with history `moves + [played]`.
  - The result has the same shape as a best-move result, plus `replyTo: played` and `fen: fen'`.
  - It has its own saved-answer key.
  - If `played` is illegal, the error is `bad_request`. Add it to CODES. The panel adds the copy.
  - Game over after `played` uses the existing `game_over` path.
- **Token saved.**
  - When a *valid* token is saved (`token` changes in storage to `hf_…`), the background sends
    `{ type: "tokenSaved" }` to each tab whose last ask ended with `quota`. Track the tab IDs in memory; losing
    them when the worker restarts is fine.
  - `chrome.tabs.sendMessage` needs no new permission. **Add no permissions or host permissions.**
- **Prefs.** `getPrefs` also returns `guessFirst` and `glossary`. Both are booleans, and both are `true` unless
  storage holds `false`. Options writes these keys to storage directly, as a trusted context. `setPrefs` does not
  accept them.
- Unit tests cover everything above, including perft-style counts for `legalMoves`: 20 from the start position,
  48 from "Kiwipete" at depth 1, checkmate and stalemate give `[]`, and castling through check is excluded.

## UI (Fable): content/panel.js, content/glossary.js (new), options.html, options.js, manifest.json, _locales, PRIVACY.md, README.md, CHANGELOG.md, store/*, test/panel.js, test/browser.js, test/run.js
- `manifest.json`: version `1.1.0`, and add `content/glossary.js` before `panel.js`. No other change.
- **`content/glossary.js`** defines `globalThis.AQGlossary`. It holds the term list (about 40 terms, one plain
  sentence each, in house style) and a text-to-nodes splitter. Text is only ever inserted through text nodes or
  `textContent`, never HTML.
- **Panel:**
  - the reply button and reply card ("Queen's reply to 14…Nf6", "What White plays against it")
  - the guess field in the thinking state, plus the guess outcome line on the card
  - the mini board
  - the auto-retry countdown on asleep errors
  - handling `{ type: "tokenSaved" }` with `chrome.runtime.onMessage` in the content script, which re-asks only
    when the shown error is `quota`
  - `bad_request` error copy
- **Options:**
  - a "Hugging Face token" section with the three-step guide, reachable at `options.html#token`. The quota action
    opens it, so extend the `openOptions` message with an optional `{ hash: "token" }`. That one background line
    is yours. Keep it to that line.
  - two toggles: "Let me guess first" (`guessFirst`) and "Explain chess terms" (`glossary`)
- **Docs:**
  - **PRIVACY.md:** a reply ask sends one more position of the same kind, and guesses and glossary use stay on the
    device. Write "Applies to Ask Queen 1.1.0 and later."
  - **CHANGELOG** 1.1.0, plus the README and the store listing
  - the version asserts in tests
- Until the logic lands in your worktree, use the functions above as if they exist. Tests that need them may stub
  them, but the final merge runs against the real ones.

## Both
- No new permissions, dependencies or build step. Simple, concise code, matching the existing style and comments.
- No network calls except the existing Space calls.
- Commit on your branch from `229599835+mithileshkowshik-wq@users.noreply.github.com`, with no Co-Authored-By line
  and no Claude or AI attribution.
- Run the tests that cover your files. The full suite (`caffeinate -i node test/run.js dev`) runs at merge.
