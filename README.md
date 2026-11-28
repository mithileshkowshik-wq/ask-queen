# Ask Queen

Ask Queen is a Chrome extension for the moment after a game when the review tells you a move was good or bad but not
why. On chess.com and lichess.org it reads the position you are looking at and asks
[QUEEN](https://huggingface.co/princeton-nlp/queen_pawn-8) (`princeton-nlp/queen_pawn-8`, a chess language model from
Princeton NLP) for its move and the reasoning behind it.

Unofficial. Not affiliated with or endorsed by Chess.com, Lichess, Princeton NLP or Hugging Face.

A note on names: QUEEN is the model, and the QUEEN servers are the community-run machines that host it. The panel
and Settings call the model Queen for short, so text quoted from them is spelled that way.

## What it does and doesn't do

It does:

- **Compare a move with QUEEN's.** Click a move, then **Would Queen play 14...Nf6?** QUEEN analyses the position
  *before* that move and says what it would play. If that is the move you clicked, QUEEN agrees and explains it. If
  not, you get QUEEN's move and its reasons.
- **Find QUEEN's move.** **Queen's move for White** asks what QUEEN would play in the position on the board.
- **Show QUEEN's reply to your move.** When QUEEN prefers another move, **See Queen's reply to 14...Nf6** asks what
  QUEEN would play against the move from the game. That often shows why QUEEN didn't choose it.
- **Let you guess first.** While QUEEN thinks, the panel asks "What would you play?" and then says whether QUEEN
  plays the same move. Your guess stays on your computer.
- **Draw the position.** The answer has a small board with QUEEN's move marked, and it plays through the main line
  as you point at its moves.
- **Explain chess terms.** Words such as "fork" and moves such as "Nxe5" in QUEEN's text have a one-line
  explanation, on a dotted underline.
- **Read the position for you**, including whose move it is. When it can't tell, it asks you: White or Black.

It doesn't:

- **Judge your move directly.** QUEEN explains only its own choice, and the panel says so under the buttons, before
  you wait: "Queen always explains its own move. It comments on Nf6 only if it considered it." When QUEEN prefers
  another move and has nothing on yours, the answer says "This explains Bd7. Queen can't judge Nf6 directly." If
  QUEEN's own text happens to rate the move you played, that note is shown first, under "Queen on 14...Nf6", and it is
  still QUEEN's view of its own alternatives, not a check of your move. **See Queen's reply to 14...Nf6** doesn't
  grade the move either: it shows QUEEN's move for the other side, and you draw the conclusion.
- **Replace an engine.** QUEEN is a language model. Its explanations can be wrong, and the panel says so on every
  screen. Check anything that matters with an engine: every answer has a link that opens its position in lichess
  analysis.
- **Work during a game**, on puzzles, or on Chess960 and other variants. See [Fair play](#fair-play).
- **Run on your computer.** QUEEN needs a large GPU, so the extension uses free community servers. They can be slow,
  out of quota, asleep or gone. Only the last step, shortening QUEEN's answer into a card, happens on your computer.

## Install

**Chrome Web Store.** Not listed yet. Once it is, install it from the listing and skip the steps below.

**Unpacked, from this folder.**

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this folder.

It needs a recent version of Chrome. The exact minimum is `minimum_chrome_version` in `manifest.json`.

## Use

**chess.com.** Open a finished game in Game Review or Analysis and click a move in the move list.

**lichess.org.** Open the analysis board, a study, or a finished game, and click a move. Variations work: the line you
selected is the line QUEEN gets.

Then, on either site:

1. Click **♛ Ask Queen** in the bottom corner. The first time, a short notice explains where your position is sent.
2. Click **Would Queen play 14...Nf6?** or **Queen's move for White**. The button names exactly what will be asked.
3. Wait. An answer usually takes 15 to 60 seconds, and the free servers queue requests, so it can take longer. After
   two and a half minutes the extension gives up and tells you. **Cancel** stops it at any time.

While you wait for QUEEN's own move, the panel asks **What would you play?** Type a move the way the move list
writes it (Nf3, exd5, O-O) and press Enter, or ignore the field. The answer then says "You guessed Nf3. Queen plays it
too." or names QUEEN's move. The guess is checked on your computer and is never sent or saved. **Let me guess first**
in Settings switches the field off.

You don't have to keep the panel open while you wait. Close it and the question keeps running: the Ask Queen button
says "Thinking…", then "Answer ready", and opening the panel shows the answer.

The answer is a short card, described under [The answer card](#the-answer-card). When QUEEN prefers a different
move from the one played, **See Queen's reply to 14...Nf6** asks one more question: QUEEN's move in the position
after 14...Nf6. Its card is titled "Queen's reply to 14...Nf6".

Under the card:

- **Copy FEN** copies the analysed position.
- **Ask again** gets a fresh answer.
- **Check with an engine on lichess** opens that position on lichess's analysis board in a new tab. Nothing is sent
  to lichess unless you click it.

An answer is kept on your device for up to 30 days, so the same question opens at once the next time, marked "saved
answer". **Settings** shows how many are kept and has a **Clear saved answers** button.

Good to know while you use it:

- **The panel follows the board.** Step to another move and the buttons change with it. While a piece is still
  moving, the panel says "Reading the board…" and the buttons are off for a moment. An answer for the earlier
  position is marked "The board has moved", with one button to ask about the new one.
- **If the move list can't be used** (some custom positions, or a list that disagrees with the pieces), QUEEN works
  from the pieces instead. The panel shows how it decided whose move it is, with a switch. Castling rights are then a
  guess, and the panel says so. Only **Queen's move for …** is offered, because comparing a move needs the position
  before it.
- **Leaving the page stops the question.** So does a different question, or a page where Ask Queen is off. Stepping
  through the moves of the same game does not.
- **Move the panel** with the arrow in its header if it covers something. The side is remembered.
- **Keyboard.** **Alt+Q** (⌥Q on a Mac) opens the panel wherever the Ask Queen button is showing, with focus on the
  main button. The panel's footer shows the key you actually have. Chrome can leave the key unbound, most often when
  the extension was already installed before the shortcut was added: if nothing happens, or the footer shows no
  key, set it at `chrome://extensions/shortcuts`. Tab reaches the launcher and everything in the panel, and Escape
  closes the panel when focus is in it.

## The answer card

The answer is a short card, so you can take it in while you look at the board. From the top:

- **The position QUEEN analysed, and its move**: "Queen plays 14...Bd7", "Queen agrees with 14...Nf6", or "14...Nf6
  was played. Queen prefers 14...Bd7." Any caveat comes next: the answer was cut off, the move was taken from QUEEN's
  text, or the board has moved since.
- **Queen's estimate**: a signed number in pawns in a small chip (light when White is ahead, dark when Black is) and
  who is better in words, for example "+1.51, White is better".
- **The board and the main line**: a small board of the position QUEEN analysed, seen from the side to move, with
  an arrow for QUEEN's move. Beside it is QUEEN's line as numbered moves, with its own move highlighted. Point at a
  move in the line, or tab to it, and the board shows the position after that move, with the move's two squares
  marked. Moving away puts the board back.
- **Why 14...Bd7**: up to three short reasons.
- **Key idea**: one line, when QUEEN states a plan.
- **Other moves**: up to three moves from QUEEN's own list, each with a tag such as "Also good" or "Slightly worse"
  and one line.
- **Queen's full answer**: everything QUEEN wrote, collapsed and one click away.

Where the text comes from:

- **QUEEN's own, checked or read off by fixed rules:** the move, the estimate, the main line, which other moves are
  listed and their tags. No second model ever writes a move, a number or a verdict.
- **Shortened on your computer:** the reasons, the key idea and the line beside each other move. When Chrome's
  on-device AI model is ready, it writes them from QUEEN's text, and each sentence is checked against that text: one
  that names a move, a square or a number QUEEN didn't is thrown away. Otherwise they are QUEEN's own sentences,
  picked and trimmed by rules. Either way nothing extra is sent anywhere.
- **One line under the card says which it was**, for example "Chrome's built-in AI shortened the rest on this
  device."

Chess terms and moves in the card and in the full answer have a dotted underline the first time they appear. Point
at one, or tab to it, for one plain line, such as "Nxe5: knight takes on e5". The explanations are a fixed list in the
extension, written for this purpose and not by QUEEN. **Explain chess terms** in Settings switches them off.

A shortened sentence can still miss QUEEN's meaning, and QUEEN itself can be wrong, so the full answer is always
there. When there is nothing to shorten, for example when QUEEN named no clear move, the card says so and shows the
full answer open.

Chrome's model is optional. **Settings** shows whether Chrome has it, and has a **Download** button when it can be
downloaded (several GB, one time, shared by Chrome). It needs a computer with about 22 GB of free disk space and
either a graphics card with more than 4 GB of memory or 16 GB of RAM and 4 processor cores. Asking a question never
starts that download.

## Fair play

Ask Queen is for games that are over. It shows its button only where the page gives positive evidence of a finished
game, Game Review, an analysis board or a study. Otherwise it shows nothing:

- **Games in progress** (live, daily and correspondence, whether you are playing or watching), including lichess
  analysis of a correspondence game that is still going.
- **Puzzles**, solved or not.
- **Chess960 and every other variant.** QUEEN only knows standard chess.
- **Pages it doesn't recognise.** If it can't establish that a game is over, it stays hidden.

If you reach one of these, the question in flight is cancelled and any answer is removed, whether the panel is open
or closed. An open panel shows why ("Available after the game ends"), with Close as the only button.

The limit of this rule: the extension can't stop anyone copying a position into an analysis board by hand. Using any
outside help during a game breaks the sites' rules, and that is on the player.

## Privacy

The full policy is in [PRIVACY.md](PRIVACY.md). In short:

- **Nothing is sent until you click** an ask button. No background calls, no analytics, no ads.
- **Each click sends** the position (FEN), the moves (SAN) and the generation settings to a QUEEN server. If you saved
  a Hugging Face token, it is sent too. Nothing else: no username, game link, clock or chat. **See Queen's reply to
  …** sends one more request of the same kind.
- **A question the first server can't take is retried once** on a backup server, which then receives the same request. Once a server has accepted a question, it is never sent again.
- **A question is repeated without a click in two more cases:** while a sleeping server wakes up (after a 30-second
  countdown you can cancel, twice at most, with the panel open), and when you save a token for a question that ran
  out of quota.
- **Guesses and chess-term explanations stay on your device.** A guess is never sent and never saved.
- **The servers are third parties.** They are community-run Hugging Face Spaces, `boneyland/queen-pawn-8` and
  `hugging-apps/queen-pawn-8`. They are not run by Chess.com, Lichess, Princeton, Hugging Face or this project, and
  the people who run them can see what is sent.
- **Stored in your browser only:** your token, your server choices, a few panel preferences, and QUEEN's answers
  for up to 30 days. **Clear saved answers** in Settings removes the answers.
- **The lichess link is an ordinary link.** Clicking it opens lichess.org with the analysed position in the address.
- **The answer is shortened on your device**, by Chrome's built-in AI model when it is ready and by the extension's
  own rules otherwise. Nothing extra leaves your browser for that.

## Hugging Face token

Ask Queen works without a token. The free servers answer only a few questions per visitor, so sooner or later the
panel says **The free quota is used up**. A free Hugging Face token raises that limit.

1. In the panel, click **Add a free Hugging Face token**. Settings opens at a three-step guide. (The extension's
   toolbar icon opens Settings too.)
2. Create a free Hugging Face account, or sign in.
3. Create a token at `huggingface.co/settings/tokens`. Make it **read-only**, just for Ask Queen, with no access to
   private models or data.
4. Paste it under **New token** and click **Save token**. The tab that ran out of quota asks again by itself. No
   reload is needed.

What to know about the token:

- It is sent only with your questions, and only to the server being asked: always to a built-in server, and to a
  custom server only if you ticked the box for it. The servers are run by community members, not by Hugging Face,
  Princeton or this project. That is why it should be read-only and used for nothing else.
- Once saved, Settings shows only its last four characters (`hf_…abcd`). It is never shown in full again and never
  synced. Web pages, including chess.com and lichess, can't read it.
- **Remove token** deletes it from the browser. To cancel it everywhere, revoke it on Hugging Face.

## Troubleshooting

| The panel says | What it means | What to do |
|---|---|---|
| No **Ask Queen** button | The page is a game in progress, a puzzle, a variant, or one the extension doesn't recognise. | Open the finished game, its review, or an analysis board. |
| **Can't read this board** | The pieces don't make a legal position right now, often mid-animation. | Step to another move, or click **Read the board again**. |
| "The move list and the board disagree…" | The moves don't lead to the position shown. | Nothing: QUEEN works from the pieces. Check the side to move. |
| "The board has moved, so nothing was sent." | The position moved between showing the button and your click. | Check the button's label and click again. |
| **Queen didn't name a clear move** | The answer had no move the server could verify. | Read the explanation, or click **Ask again**. |
| "The answer was cut off." | QUEEN ran out of room before finishing. | Click **Try the other server**. |
| **Queen analysed a different position** | The answer didn't match the board you asked about, so it was discarded. | Click **Work from the pieces**, or **Ask again**. |
| **The free quota is used up** | The free servers answer only a few questions per visitor. | Add a free Hugging Face token, or try again later. |
| **Your token was rejected** | The server refused the saved token. | Replace or remove it in Settings. |
| **Can't reach Queen's server** | The connection failed. | Check your connection, then **Try again**. |
| **Queen's server is waking up** | Free servers sleep when idle. | Wait: the panel asks again after 30 seconds, twice at most. **Try now** asks at once, and **Cancel** stops it. |
| **Queen can't reply to this move** | The move to answer didn't fit the position that was read. | Click **Back to the position**, then ask again. |
| **Queen took too long** | No answer within the time limit. | **Try again**, ideally at a quieter time. |
| **Queen's servers are busy** | Too many questions are queued. | Wait, then **Try again**. If the server says how long, the button counts down. |
| **Another tab is already asking Queen** | QUEEN answers one question at a time per browser. | Wait for that answer, then **Try again**. |
| **Both servers are unavailable** | Neither free server answered. | Try later, or set up a custom server. |
| **Queen can't use this position** | The server rejected the moves or the position. | Click **Work from the pieces**, or check the side to move. |
| **The game is over here** | The position is checkmate or stalemate. | Pick an earlier move. |
| **The server's format changed** | The reply wasn't in a shape the extension understands. | Update Ask Queen, or click **Try the other server**. |
| **The question was stopped** | The request ended before an answer came. | Click **Try again**. |
| **Ask Queen was updated** | The extension was updated or reloaded while the page was open. | Click **Reload this page**. |

Every error has a collapsed **Details** line with the technical reason.

## Custom server

If you run your own copy of a QUEEN Space on Hugging Face, Ask Queen can use it.

1. Open Settings and enter the Space's own address under **Custom server**, like
   `https://your-name-your-space.hf.space` (not its `huggingface.co` page).
2. Choose which built-in server it answers like: `/analyse_position` (boneyland) or `/analyze` (hugging-apps).
3. Click **Save custom server**. Chrome asks you to allow that one address, and nothing else.
4. Under **Server**, choose **Your custom server** to ask it first.

Your token is **not** sent to a custom server unless you tick the **Send my Hugging Face token to …** box for that
address. The choice covers that one address: change the address and you have to tick it again.
**Remove custom server** forgets it and gives back Chrome's access to it.

## Test and package

Tests are dev-only and nothing in `test/` ships.

```sh
cd test
npm install
npx playwright install chromium   # once
npm test
```

One command runs everything: unit tests, the DOM fixtures for both sites, and an end-to-end run of the real unpacked
extension in Chromium against a mocked server. Results and a screenshot of every panel state are written to
`docs/review/evidence/round-dev/`.

To build the zip for the Chrome Web Store:

```sh
sh scripts/package.sh
```

It writes `dist/ask-queen-<version>.zip` from an allowlist: the manifest, the scripts, the settings page, the icons,
`_locales/` and `LICENSE`. Tests, docs and `store/` are left out.

The code is plain JavaScript with no build step and no runtime dependencies:

- `content/chess.js`: chess helpers with no page access, shared with the background.
- `content/common.js`, `content/lichess.js`, `content/chesscom.js`: read the position from the page.
- `content/format.js`: shortens QUEEN's answer into the card's short points, on the device.
- `content/glossary.js`: the chess terms and their one-line explanations.
- `content/panel.js`: the launcher and the panel, including the answer card and its mini board.
- `background.js`: the only code that talks to the servers.
- `options.html`, `options.js`: Settings.
- `store/`: Chrome Web Store listing material. `docs/`: review notes and the owner's live checks.

## Known limits

- **The servers aren't ours.** Both are free community servers (Hugging Face Spaces). They can be slow, out of quota, asleep, changed or gone,
  and nobody has promised otherwise.
- **QUEEN explains its own move**, not an arbitrary one. Its reply to your move is also its own move, for the other
  side.
- **The glossary is short and literal.** It knows about 40 terms and reads moves from their notation alone, so it
  can mark a word used in another sense, and it explains each term once per answer.
- **Answers can be wrong**, cut off, or missing a clear move. The panel labels each case.
- **The card is a shortened answer.** Its short sentences can lose or bend QUEEN's meaning, and a tidy card doesn't
  make the answer more certain. The number is QUEEN's estimate, not an engine's evaluation.
- **Standard chess only**, and never during a game.
- **Working from the pieces is less exact.** Castling rights are guessed from where the kings and rooks stand, and the
  move number isn't known, so QUEEN's move is shown without one and its main line is numbered from the position
  you asked about.
- **chess.com variations** are read as a line only when the page exposes how the moves connect. Otherwise QUEEN works
  from the pieces.
- **Site changes can break reading.** Both sites change their pages without notice. The extension checks the move list
  against the pieces and stops rather than guess, so the usual symptom is "Can't read this board", not a wrong answer.
- **One question at a time** per browser, with a short pause between questions, out of courtesy to the free servers.
- **A saved answer is the answer you got before.** A repeat question shows it again for up to 30 days. **Ask again**
  asks QUEEN afresh.

## More detail

- [PRIVACY.md](PRIVACY.md): what is sent, to whom, and what is stored.
- [docs/output-format.md](docs/output-format.md): the answer card, who writes each part of it, and how the short
  text is checked.
- [docs/threat-model.md](docs/threat-model.md): what the extension protects, from whom, and what it can't.
- [docs/perf.md](docs/perf.md): the measured cost of the extension on a page when the panel is closed.
- [docs/live-checklist.md](docs/live-checklist.md): the owner's checks on the live sites.
- [docs/a11y-walkthrough.md](docs/a11y-walkthrough.md): what a screen reader is given at each step, with a VoiceOver
  checklist still to be run.
- [CHANGELOG.md](CHANGELOG.md): what changed in each version.

## Licence

The extension's code is MIT licensed. QUEEN is a separate work with its own terms. See [LICENSE](LICENSE).
