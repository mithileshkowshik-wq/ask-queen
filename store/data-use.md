# Data use answers

For the "Data usage" section of the dashboard's Privacy practices tab. These answers match `PRIVACY.md`. If one
changes, change the other.

## What user data does the extension collect or use?

| Dashboard category | Answer | Why |
|---|---|---|
| Personally identifiable information | No | No name, email, address or ID is read or sent. |
| Health information | No | |
| Financial and payment information | No | |
| **Authentication information** | **Yes** | An optional Hugging Face access token the user pastes into Settings. It is stored on the device and sent as an `Authorization` header to each QUEEN server a question is sent to (the server tried first and, if that attempt fails, the backup), so the user gets a larger free quota. It goes to a custom server only with a separate opt-in for that exact address. |
| Personal communications | No | Chat on the chess sites is not read. |
| Location | No | The extension does not read or send location. As with any web request, the QUEEN server sees the user's IP address. |
| Web history | No | Page addresses are not collected or sent. |
| User activity | No | No clicks, keystrokes or browsing behaviour are logged or sent. |
| **Website content** | **Yes** | The chess position and move list shown on chess.com or lichess.org. They are read inside the browser to label the buttons, and sent only when the user clicks an ask button: to the QUEEN server tried first and, if that attempt fails with a temporary error, once to the backup server. "See Queen's reply to …" (1.1.0) is one more ask button and sends the same data, with the played move added to the moves. |

## Who receives it

Every server a question is sent to receives the position, the moves and the generation settings, whether or not it
answers. That is the server tried first and, only if that attempt fails with a temporary error (unreachable, asleep
or timed out), one backup server. Both always come from this list:

- `boneyland-queen-pawn-8.hf.space` and `hugging-apps-queen-pawn-8.hf.space`, two community-run Hugging Face Spaces
- a custom Space the user configured and approved in Chrome, if any

The token (if set) goes to a built-in server whenever it is tried, first or as backup. It goes to a custom server
only with a separate opt-in for that exact address, and saving a different address clears the opt-in.

These transfers are the extension's single purpose and are disclosed in the first-use notice, in Settings and in the
privacy policy.

A question the user has asked is sent again without another click in two cases (1.1.0). It is the same request to
the same servers, and nothing new is collected:

- the answer was "Queen's server is waking up": the panel counts down 30 seconds and asks again, at most twice, only
  while the panel is open and its tab is visible. The user can cancel the countdown.
- the answer was "The free quota is used up" and the user then saves a token in Settings: the tab that asked sends
  the question again, with the token.

## Links the user can click

Two links in the panel open another site in a new tab. The extension makes no request for either, and neither needs
a permission.

- **Check with an engine on lichess**, under each answer, is an ordinary link to
  `https://lichess.org/analysis/standard/<FEN>`. If the user clicks it, the browser opens lichess.org with the
  analysed position in the address, without a referrer. This is the same "Website content" already answered Yes
  above, going to one more recipient, only on that click. It is disclosed in the privacy policy, and the link's own
  text names lichess.
- **Review it on the Chrome Web Store** is shown once the user has had a few answers. Its address holds only the
  extension's ID. No user data is in it, and nothing is offered for a review.

## Stored on the device

Kept in `chrome.storage.local`, in this browser profile only and never synced:

- the settings (token, server choice, custom server and its token opt-in) and the panel preferences. The token is
  sent as the table above says. The rest is only used on the device.
- Queen's answers, with the position and moves they answer, for up to 30 days and about 200 at most, so a repeat
  question needs no request. They are never sent anywhere. The user can see the count and clear them in Settings.
  Changing the token or server settings clears them too.
- a count of answers received and whether the user has closed the one-time review request. Neither is sent anywhere.

Local storage is not collection or transfer, so it changes no answer in the table above. The saved answers hold the
same "Website content" (a chess position and its moves) that the table already declares.

## Processing on the device

After a QUEEN server answers, the extension shortens the answer into a few points inside the browser. It uses Chrome's
built-in on-device model (the Prompt API, Gemini Nano) when Chrome already has it, and its own fixed rules otherwise.
This step makes no request and sends nothing, so it adds no data category and no recipient to the answers above, and
it needs no permission. The model is given the answer as the panel shows it, never the token.

Two more things run only in the browser (1.1.0). A move the user guesses while waiting is checked against the legal
moves by the extension's own code: it is never sent and never stored. Chess terms and moves in the answer get a
one-line explanation from a fixed list shipped in the extension: nothing is looked up. Neither adds a data category
or a recipient. Two on/off settings for them are stored on the device with the other preferences.

The extension never starts the model download on its own. Settings has a Download button; if the user clicks it,
Chrome downloads its own model from Google, and nothing from the extension is part of that download.

The developer receives nothing. There is no developer server, no analytics and no advertising.

## Certifications

Tick all three:

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases.
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes.

Basis for the first: sending the position and token to the QUEEN servers is necessary to provide the user-facing
feature, is initiated by the user's click, and is disclosed before first use. The lichess link is a navigation the
user starts by clicking a link that names its destination.

## Privacy policy URL

https://github.com/mithileshkowshik-wq/ask-queen/blob/main/PRIVACY.md

## Remote code

"No, I am not using remote code."

Chrome's built-in model is a browser feature the extension calls through a web API. It is not code the extension
loads or runs.
