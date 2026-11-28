# Changelog

All notable changes to Ask Queen. Versions follow [semantic versioning](https://semver.org/), and the version here
matches `manifest.json` and the name of the packaged zip.

## 1.1.0 (2026-11-28)

No new permissions. One new kind of ask, which sends the same data as the others.

### Added

- **Queen's reply to your move.** When Queen would have played a different move, the answer has a button, **See
  Queen's reply to 14...Nf6**. It asks for Queen's move in the position after the move that was played, so you see
  what the move allows. Queen still doesn't grade the move: the card is titled "Queen's reply to 14...Nf6" and shows
  what the other side plays against it.
- **Guess first.** While Queen is thinking about its own move, the panel asks "What would you play?" The move you
  type is checked against the legal moves on your device, and the answer says whether Queen plays it too. A guess is
  never sent and never saved.
- **A mini board in the answer.** The position Queen analysed, with an arrow for its move. Point at a move in the
  main line, or tab to it, and the board shows the position after that move. The board is drawn by the extension:
  there are no image files.
- **Chess terms explained.** Words such as fork, pin and outpost, and moves such as Nxe5, get a dotted underline in
  Queen's text. Point at one, or tab to it, for one plain line: "Nxe5: knight takes on e5". Each is marked the first
  time it appears in the card and in the full answer.
- **A token guide in Settings.** **Add a free Hugging Face token** now opens Settings at a three-step guide: create a
  free account, create a read token, paste it.
- **Settings: In the panel.** Two switches, **Let me guess first** and **Explain chess terms**. Both are on to begin
  with.

### Changed

- **A saved token asks again by itself.** If a question ran out of quota and you then save a token in Settings, the
  tab that asked sends the question again. Before, you had to go back and click **Try again**.
- **A sleeping server is retried for you.** "Queen's server is waking up" now counts down 30 seconds and asks again,
  with **Try now** and **Cancel**. It does this twice at most for one question, and only while the panel is open and
  its tab is showing. After that, the plain **Try again** is back.
- **The main line sits beside the board**, in the same place in the card as before.
- **The privacy policy** covers the reply ask, the two automatic repeats above, and says that guesses and chess-term
  explanations stay on the device.

## 1.0.1 (2026-11-28)

### Added

- **Check with an engine on lichess.** Every answer has a link that opens the position Queen analysed on lichess's
  analysis board, in a new tab. It is an ordinary link: nothing goes to lichess unless you click it, and it needs no
  new permission.
- **Saved answers.** Answers are kept on your device for up to 30 days, about 200 at most, so a repeat question opens
  at once and doesn't use the free servers. Such an answer is marked "saved answer". Settings shows how many are
  kept and has **Clear saved answers**. Changing the token or server settings clears them too.
- **A one-time review request.** After a few answers, one small line under an answer asks for a review on the Chrome
  Web Store. The link or its × ends it for good. Nothing is offered for a review.

### Changed

- **The ask buttons say what Queen can answer.** "Explain 14...Nf6" is now "Would Queen play 14...Nf6?", and "Best
  move for White" is now "Queen's move for White". A line under them says, before the wait, that Queen always
  explains its own move and comments on yours only if it considered it.
- **One line less on a disagreement.** When Queen prefers another move and has a note on the move played, the note
  now follows the headline directly. "This explains Bd7. Queen can't judge Nf6 directly." still appears when Queen
  has nothing on the move played.
- **Closing the panel no longer stops the question.** The Ask Queen button says "Thinking…" and then "Answer ready",
  to screen readers too, and opening the panel shows the answer. Cancel, a different question, leaving the page and
  reaching a page where Ask Queen is off still stop it.
- **Answers are stored, not only remembered.** 1.0.0 kept recent answers in memory for 15 minutes and never wrote
  them to disk. They are now in the browser's local storage for up to 30 days. The privacy policy and the first-use
  notice say so.

## 1.0.0 (2026-11-19)

First version prepared for the Chrome Web Store.

### Added

- **Fair-play gating.** The launcher appears only on finished games, Game Review, analysis boards and studies. Games in
  progress, puzzles, variants and unrecognised pages get nothing. Reaching one with the panel open cancels the request
  and removes the answer.
- **First-use notice** naming the third-party servers, with a link to the privacy policy.
- **Typed errors.** Each failure has its own state with a plain headline, one sentence, one action and collapsed
  details, including "Both servers are unavailable".
- **Waiting states:** "Still waiting" after 60 seconds and "Trying the backup server".
- **Out-of-date answers** are marked when the board moves, with one button to ask about the new position.
- **"Try the other server"** on answers that were cut off.
- **Settings:** Remove token, a token format check, a custom server on your own Hugging Face Space, and a separate
  consent before your token is sent to it. The consent belongs to one address and is cleared when the address changes.
- **Keyboard shortcut.** Alt+Q opens the panel where the launcher is showing. The panel shows the shortcut, and it
  can be changed at `chrome://extensions/shortcuts`.
- **Dock left or right**, remembered.
- **Retry timing.** When a server says how long to wait, the retry button counts down. A question from another tab
  gets its own message: "Another tab is already asking Queen".
- **Privacy policy, licence, this changelog,** and the Chrome Web Store listing material in `store/`.
- A 32 px icon.

### Changed

- **Position reading is strict.** A move list is used only when every move is valid and the list agrees with the
  pieces on the board. Otherwise Queen works from the pieces and the panel says so.
- **Custom starting positions** are sent from their real start, not replayed from the standard one.
- **The click re-reads the board.** If the position changed since the button was labelled, nothing is sent.
- **Answers are checked** against the position you asked about. An answer for a different position is discarded.
- **The explanation is built as page elements, never parsed as HTML**, so nothing a server sends can become markup.
- **Only verified moves are headlines.** A move becomes "Queen plays …" or a verdict only when the server checked it
  for legality. Anything else is shown as "Queen's text suggests … (unverified)".
- **The result card** follows one order: position, headline, caveats, evaluation, critical line, explanation, actions,
  server and time.
- **The panel follows the board** as it changes, not on a timer.
- **Timeouts:** 20 seconds to connect, 45 seconds of silence, 150 seconds in total. The backup server is tried once,
  and only for failures that may be temporary.
- **Courtesy to the free servers:** one question at a time, a short pause between questions, and a 15-minute memory of
  recent answers. "Ask again" asks afresh.
- **Accessibility:** focus returns where it came from on close, Escape closes only from inside the panel, keys typed
  in the panel don't trigger site shortcuts, answers and errors are announced, and controls meet contrast and size
  targets.

### Security

- **Permissions narrowed** to the two built-in servers. Any other server is an optional permission for one exact
  address, requested when you save it.
- **The token is locked away** from the scripts that run in chess.com and lichess.org, is shown only by its last four
  characters, and is never put back into the Settings field.
- **The background checks** who is asking and what is asked before any request is made.

## 0.1.0 (2026-11-19)

Development build, loaded unpacked. Explain and Best move on chess.com and lichess.org through two community servers.
