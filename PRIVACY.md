# Ask Queen privacy policy

Last updated: 28 November 2026. Applies to Ask Queen 1.1.0 and later.

Ask Queen is a Chrome extension with one purpose: to explain a position from a finished or analysed game of standard
chess on chess.com or lichess.org, using the QUEEN chess language model. This policy says what the extension sends,
to whom, and what it keeps.

## The short version

- Nothing leaves your browser until you click an ask button in the Ask Queen panel.
- A click sends the chess position, its moves and a few generation settings to a QUEEN server. If you saved a Hugging
  Face token, the token is sent too.
- If that server can't take the question (it can't be reached or is asleep), the same request is sent once to a backup server.
- **See Queen's reply to …** sends one more request of the same kind: the same position and moves, with the move
  that was played added to them.
- A question you asked is repeated without another click in two cases only: while a sleeping server wakes up (at
  most twice, with the panel open), and after you save a token for a question that ran out of quota.
- Those servers are run by third parties, who can see what is sent.
- The answer is then shortened into a few points on your device, by Chrome's built-in AI model when it is ready and
  by the extension's own rules otherwise. Nothing extra leaves your browser for that.
- Answers are kept on your device for up to 30 days, so a repeat question needs no request. You can clear them in
  Settings.
- A move you guess while Queen is thinking, and the explanations of chess terms, stay on your device. A guess is
  never sent and never saved.
- Each answer has a link to lichess's analysis board. If you click it, your browser opens lichess.org with the
  position in the address.
- There are no analytics, no ads, no tracking, and nothing is sold.

## What is sent, and when

A request is made only when you click one of these in the panel: **Would Queen play …?**, **Queen's move for …**,
**See Queen's reply to …**, **Ask again**, **Try again**, **Try now**, **Try the other server**, or the re-ask button
on an out-of-date answer. Opening a page, opening the panel and stepping through moves send nothing. Closing the
panel does not stop a question you have already asked: it runs to its answer, and no new request is made for that.

**See Queen's reply to …** appears when Queen would have played a different move from the one in the game. It asks
for Queen's move in the position after the move that was played. The request is of the same kind as the others: the
same starting position, and the moves up to and including that move. Nothing about you or the page is added.

Each request contains:

| Sent | What it is |
|---|---|
| The position | A FEN string: where the pieces are, whose move it is, castling rights, en passant square and move counters. |
| The moves | The moves from that position to the one you asked about, in standard notation (SAN). Empty when the extension works from the pieces alone. |
| Generation settings | The answer length limit, the temperature, a seed number and, for one server, a fixed instruction sentence. None of these describe you. |
| Your Hugging Face token | Only if you saved one in Settings. Sent as an `Authorization` header over HTTPS. |

If the first server can't take the question (it can't be reached, is asleep, or doesn't accept the request in time),
the same request is sent once to a backup server. Once a server has accepted a question, it is not sent again. So
one question can reach two servers, and each server that is tried receives the request whether or not it answers.

A question you have asked is sent again without another click in these cases, and no others. Each time it is the
same request, and the board is read again first: if the position has changed, nothing is sent.

- **The backup server**, as described above.
- **A server that is waking up.** When the answer is "Queen's server is waking up", the panel counts down 30 seconds
  and asks again. It does this at most twice for one question, and only while the panel is open and its tab is
  showing. **Cancel** stops it, and **Try now** asks at once.
- **A token saved after the quota ran out.** If a question ended with "The free quota is used up" and you then save
  a token in Settings, the tab that asked sends the question again, now with the token.

The extension does not send your username, the game's link or ID, the page address, clocks, chat, cookies, or anything
else from the page. Requests are made without cookies and without a referrer. As with any web request, the server also
sees your IP address and ordinary browser headers such as the user agent.

## Who receives it

Every request goes to a server on this list and nowhere else:

- `https://boneyland-queen-pawn-8.hf.space`, a community-run Hugging Face Space that hosts the QUEEN model. Tried
  first unless you choose otherwise.
- `https://hugging-apps-queen-pawn-8.hf.space`, a second community-run Space with the same model.
- Your own custom Space at an `https://….hf.space` address, only if you set one up in Settings and approve that
  address in Chrome.

The server you chose in Settings is tried first. The backup for a failed attempt is the other built-in server, or the
default one when your first choice is a custom server. **Try the other server** asks them in the opposite order.

These servers are third parties. They are not operated by Chess.com, Lichess, Princeton NLP, Hugging Face or the
author of this extension. The people who run a Space, and Hugging Face as its host, can see the contents and headers
of each request, including your token if you saved one. What they log or keep is outside this extension's control;
see [Hugging Face's privacy policy](https://huggingface.co/privacy). For that reason, use a read-only token made just
for Ask Queen, with no access to private models or data.

Your token is sent to a built-in server whenever that server is tried, as the first choice or as the backup. It is
sent to a custom server only if you ticked the **Send my Hugging Face token to …** box for that exact address when
you saved it. Without that, requests to the custom server carry no token. The choice belongs to one address: saving a
different address clears it, and the token does not go to the new address until you tick the box again for it.

The author of this extension receives nothing. The extension has no server of its own.

## Guessing a move and chess terms

Two things in the panel are worked out entirely in your browser. Neither makes a request.

- **Let me guess first.** While Queen is thinking about its own move, the panel asks what you would play. The move
  you type is checked against the legal moves of the position by the extension itself. It is not sent to any server,
  it is not saved, and it is not part of a saved answer. It is gone when you ask something else or leave the page.
- **Explain chess terms.** Words such as "fork" and moves such as "Nxe5" in Queen's text get a dotted underline and
  a one-line explanation. The explanations are a fixed list inside the extension. Nothing is looked up anywhere.

Both can be switched off in Settings.

## Links that open another site

Two links in the panel open a page on another site in a new tab. The extension makes no request for either. Nothing
goes to that site unless you click, and then your browser opens the page as it would any link, without a referrer.

- **Check with an engine on lichess**, under each answer. Its address is
  `https://lichess.org/analysis/standard/` followed by the position Queen analysed (the FEN). So lichess.org receives
  that position, along with what any site you visit sees: your IP address, your browser's headers, and your lichess
  cookies if you are signed in there. Nothing else from the extension is in the address: no moves, no answer, no
  token. [Lichess's privacy policy](https://lichess.org/privacy) covers what it does with a visit.
- **Review it on the Chrome Web Store**, a one-time line under an answer after you have had a few. Its address
  holds only the extension's public store ID. Clicking the link or its × ends the request for good. Nothing is offered
  for a review, and the extension never learns whether you wrote one.

Settings has two links of the same kind, to huggingface.co, for creating an account and a token. Their addresses
hold nothing from the extension.

## Shortening the answer on your device

When a QUEEN server has answered, the extension turns the answer into a short card: a few reasons, a key idea and one
line for each other move. This step runs in your browser and makes no request of any kind.

- If Chrome's built-in AI model (Gemini Nano) is installed and ready, the extension hands it QUEEN's answer and asks
  for shorter sentences. The model runs on your device. What it is given is the answer as the panel shows it: the
  position and QUEEN's words. It is never given your token.
- Otherwise the extension picks sentences from QUEEN's answer with fixed rules.

A line under the card says which of the two wrote the short text. The move, the estimate and the main line are always
QUEEN's own.

Asking a question never downloads the model. Settings shows whether Chrome has it, and has a **Download** button when
it can be downloaded. If you click it, Chrome itself downloads the model (several GB) from Google, the same way it
would for any site or extension that uses it. That download is made by Chrome, not by Ask Queen, and carries nothing
from the extension: no position, no answer and no token. The extension stores nothing about the model.

## What is stored on your device

Stored in Chrome's local extension storage, in this browser profile only, never synced:

| Stored | Why |
|---|---|
| Your Hugging Face token | To send it with requests, if you saved one. |
| The custom server address approved for the token | To know whether the token may go to your custom server. |
| Your server choice, and a custom server's address and type | To know where to send requests. |
| Whether you have seen the first-use notice | So it is shown once. |
| Which side the panel is docked on | So it stays where you put it. |
| Whether "Let me guess first" and "Explain chess terms" are on | So the panel follows your choice in Settings. |
| Queen's answers, for up to 30 days | So a repeat question opens at once and doesn't use the free servers. See [Answers kept on your device](#answers-kept-on-your-device). |
| A count of the answers you have had, and whether you have closed the review request | So the one-time review request appears after a few answers and never again. |

Only the extension's own background and Settings pages can read the token from this storage. The extension's scripts
that run inside chess.com and lichess.org cannot, and neither can those sites. Settings shows a saved token only by
its last four characters. The token is never logged. A server that receives your token could repeat it in its answer,
so the background removes any copy of the token it finds in an answer, and any text shaped like a Hugging Face token,
before the answer reaches the page. **Remove token** in Settings deletes the token, **Clear saved answers** deletes
the answers, and removing the extension deletes everything above.

## Answers kept on your device

To avoid asking a free server the same thing twice, the extension keeps Queen's answers in Chrome's local extension
storage, in this browser profile only. They are never synced and never sent anywhere. Exactly what happens to them:

- **What is kept:** the question (the position, its moves and which button you clicked) and the answer: Queen's
  move and text, the short points if they were written with it, which server answered, and when. Your token is not
  part of it, and neither is a move you guessed or anything about the page, the game or the players.
- **How long:** an answer is reused for up to 30 days after it arrived. After that it is not shown again and is
  deleted.
- **How many:** about 200 at most. When there are more, the oldest are deleted.
- **When they are cleared:** when you click **Clear saved answers** in Settings, which also shows how many are kept;
  when you change the token or server settings; and when you remove the extension.

A saved answer is marked "saved answer" under the card. **Ask again** always skips the saved answers and asks Queen
afresh.

## What the extension reads on the page

On chess.com and lichess.org, the extension reads the board and the move list to work out the position on screen.
This happens in your browser. It leaves your browser only as the position and moves described above, and only when
you click.

On games in progress, puzzles and chess variants the extension's button is hidden and nothing is sent. If you reach
such a page after asking, the question in flight is cancelled and any answer on screen is removed, whether the panel
is open or closed. An open panel shows one short message saying why (for example "Available after the game ends"),
with Close as its only button.

## What the extension never does

- It does not sell your data, and it shares it with no one except the QUEEN servers a question is sent to: the
  server tried first and, if that attempt fails, the backup. The lichess link is yours to click or not: the extension
  itself sends lichess nothing.
- It does not use or transfer your data for anything unrelated to its single purpose.
- It does not use your data for advertising, profiling, or to determine creditworthiness or for lending.
- It contains no analytics, no trackers and no remotely loaded code.
- It does not send a position, an answer or your token anywhere to shorten an answer. That step stays on your device.
- It does not send or save the moves you guess, and it looks nothing up to explain a chess term.

Its use of data follows the Chrome Web Store User Data Policy, including the Limited Use requirements.

## Your choices

- Use it without a token. Fewer questions are answered for free, but no credential is sent.
- Remove your token in Settings at any time, and revoke it on Hugging Face.
- Clear the saved answers in Settings at any time.
- Switch off the guess field and the chess-term explanations in Settings.
- Click **Cancel** on a countdown if you don't want a question asked again by itself.
- Don't click the lichess link if you don't want lichess.org to receive the position.
- Point the extension at a server you run yourself.
- Remove the extension to delete everything it stored.

## Changes

If the extension starts sending or storing anything else, this policy and the first-use notice change first, and the
change is listed in `CHANGELOG.md`.

## Contact

Questions and requests: open an issue at <https://github.com/mithileshkowshik-wq/ask-queen/issues>.
