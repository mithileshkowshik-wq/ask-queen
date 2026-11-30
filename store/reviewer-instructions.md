# Instructions for the Chrome Web Store reviewer

For the "Test instructions" field, which allows 500 characters. Paste this (440 characters):

```
No login needed.
1. Open lichess.org/analysis and play 1.e4 e5 2.Nf3 Nc6 3.Bc4
2. Click "Ask Queen" (bottom right), then "Got it"
3. Click "Queen's move for Black". Answers take 15-60 s on free community GPU servers.
"The free quota is used up" is expected with review traffic, not a bug: wait, or add a free Hugging Face token via its button.
By design nothing appears on live games, puzzles or variants.
Settings: click the toolbar icon.
```

The fuller version below is for reference, or for a reply if the reviewer asks for more:

```
No login is required. Use the free lichess analysis board.

1. Open https://lichess.org/analysis
2. Play a few moves on the board, for example 1. e4 e5 2. Nf3 Nc6 3. Bc4. The last move stays selected.
3. Click the "Ask Queen" button in the bottom-right corner of the page.
4. The first time, a notice explains where the position is sent. Click "Got it".
5. Click "Would Queen play 3.Bc4?" (the button names the selected move) or "Queen's move for Black".
6. Wait. An answer normally takes 15 to 60 seconds. The model runs on free community GPU servers that queue requests. You can close the panel meanwhile: the "Ask Queen" button then says "Thinking…" and "Answer ready".
7. Optional. While waiting for "Queen's move for Black", the panel asks "What would you play?". Type a move such as Nf6 and press Enter, or ignore it. The guess is checked in the browser and is not sent anywhere.
8. Optional. If the answer says Queen prefers another move, "See Queen's reply to 3.Bc4" asks one more question of the same kind.

IF YOU SEE "The free quota is used up"
This is expected and is not a defect. The servers allow only a few free questions per visitor (by IP address), and review traffic can use that up. The extension is working: it has reached the server and reported the server's limit. To continue, either wait and try again later, or click "Add a free Hugging Face token". Settings opens at a three-step guide: create a free account, create a read-only token at huggingface.co/settings/tokens, paste it and save. The lichess tab then asks again by itself.

OTHER MESSAGES YOU MAY SEE
"Queen's server is waking up", "Queen took too long" or "Both servers are unavailable" mean the free servers are asleep or busy. "Queen's server is waking up" counts down 30 seconds and asks again by itself, twice at most; "Try now" asks at once and "Cancel" stops it. For the others, click "Try again" after a minute.

WHERE THE BUTTON DOES NOT APPEAR, BY DESIGN
The extension is for finished games only. It shows nothing on games in progress, on puzzles (https://lichess.org/training), on variants such as Chess960, and on pages without a board (https://lichess.org).

LINKS UNDER AN ANSWER
"Check with an engine on lichess" is an ordinary link that opens the analysed position on lichess.org in a new tab. After a few answers, one line asks for a review on the Chrome Web Store; its link or its × dismisses it for good, and nothing is offered for a review.

IN THE ANSWER
The small board is drawn by the extension (no images are loaded). Pointing at a move in the main line shows the position after it. Words with a dotted underline show a one-line explanation from a list inside the extension.

SETTINGS
Click the extension's toolbar icon. The page holds an optional Hugging Face token with a three-step guide, two switches for the guess field and the chess-term explanations, the server choice, an optional custom server, and the answers saved on the device with a button to clear them. Saving a custom server asks Chrome for access to that one address only.
```

Notes for the owner, not for the field:

- The steps use lichess because its analysis board needs no account. chess.com Game Review needs a login, so it is not
  part of the reviewer's path.
- If review happens while both community servers are down, the reviewer will see an error state, not an answer. The
  text above explains that. See the Space-owner decision in `OWNER-TODO.md`.
