// Ask Queen UI: a launcher and a non-modal panel inside one shadow root, so site CSS can't reach it.
// Reads the page only through AQ.readPosition() and talks only to the background (docs/review/contract.md).
(() => {
  // Keys typed in the panel must not reach the site's shortcuts in either phase. content/keyguard.js does this from
  // document_start; these listeners are the same guard for the capture phase (window) and the bubble phase (host).
  const host = document.createElement("div");
  const onKey = (e) => {
    if (!e.composedPath().includes(host)) return;
    e.stopImmediatePropagation();
    if (e.type === "keydown" && e.key === "Escape") closePanel(); // focus is inside the panel
  };
  for (const type of ["keydown", "keyup", "keypress"]) {
    addEventListener(type, onKey, true);
    host.addEventListener(type, onKey);
  }

  const C = globalThis.AQChess, G = globalThis.AQGlossary;
  const PRIVACY_URL = "https://github.com/mithileshkowshik-wq/ask-queen/blob/main/PRIVACY.md";
  const LICHESS = "https://lichess.org/analysis/standard/";
  const CSS = `
:host { all: initial !important; }
* { box-sizing: border-box; margin: 0; }
[hidden] { display: none !important; }

.fab, .panel {
  --ink: #19141f; --raise: #251e2e; --line: #3b3148; --edge: #857a96; --ivory: #ede6d6; --dim: #a9a0b4;
  --gold: #d9b45f; --gold-ink: #2a1f06; --amber: #e3b88a;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --serif: ui-serif, "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
  position: fixed; right: 16px; z-index: 2147483647;
  font: 14px/1.5 var(--sans); color: var(--ivory); background: var(--ink);
  border: 1px solid var(--edge); -webkit-font-smoothing: antialiased; text-align: left;
}
.left { right: auto; left: 16px; }
button, input { font: inherit; color: inherit; }
button { cursor: pointer; }
:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }

.fab {
  bottom: 44px; display: flex; align-items: center; gap: 7px; height: 36px; padding: 0 14px 0 11px;
  border-radius: 18px; font-size: 13px; font-weight: 600;
  box-shadow: 0 6px 20px rgba(8, 4, 12, .45); transition: border-color .15s;
}
.fab:hover { border-color: var(--gold); }
.fab:focus-visible { box-shadow: 0 0 0 5px var(--ink); } /* keeps the focus ring at 3:1 on any site background */
.glyph { color: var(--gold); font: 18px/1 "Apple Symbols", "Segoe UI Symbol", "Noto Sans Symbols2", "DejaVu Sans", sans-serif; }
/* Closed with an ask in flight, then with its answer waiting: the words carry the state, the pulse and the dot only decorate */
.fab[data-state="thinking"] .glyph { animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .35; } }
.fab[data-state="ready"]::after { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--gold); }

.panel {
  bottom: 16px; width: 360px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px);
  display: flex; flex-direction: column; border-radius: 14px; outline: none; color-scheme: dark;
  box-shadow: 0 18px 50px rgba(8, 4, 12, .6); animation: rise .16s ease-out;
}
@keyframes rise { from { opacity: 0; transform: translateY(8px); } }
.head { display: flex; align-items: center; gap: 6px; padding: 8px 8px 8px 16px; border-bottom: 1px solid var(--line); }
h2 { flex: 1; display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 600; }
.icon { width: 30px; height: 30px; padding: 0; border: 1px solid transparent; border-radius: 7px; background: none; color: var(--dim); font-size: 18px; line-height: 1; }
.icon:hover { border-color: var(--edge); color: var(--ivory); }
.body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 16px; }
.foot { display: flex; align-items: center; gap: 10px; padding: 8px 16px; border-top: 1px solid var(--line); color: var(--dim); font-size: 11.5px; }
.foot > :first-child { flex: 1; }
.kbd { padding: 1px 6px; border: 1px solid var(--edge); border-radius: 5px; color: var(--ivory); white-space: nowrap; }

.ask, .slot { display: flex; flex-direction: column; gap: 12px; }
.out { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--line); }
.out[hidden] { display: block !important; height: 0; margin: 0; padding: 0; border: 0; overflow: hidden; } /* kept in the accessibility tree so its live regions exist before they are written to */
.pre:not(:empty), .live:not(:empty) { margin-bottom: 12px; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.sr.pin { position: fixed; top: 0; left: 0; pointer-events: none; } /* outside the panel: fixed, so it can't add to the page's scroll area */
h3 { font: 500 21px/1.25 var(--serif); overflow-wrap: anywhere; }
.sub { color: var(--dim); font-size: 13px; }
.disc { display: inline-block; width: 10px; height: 10px; margin-right: 7px; border: 1.5px solid var(--ivory); border-radius: 50%; }
.disc.w { background: var(--ivory); }

.row { display: flex; flex-wrap: wrap; gap: 8px; }
.btn { flex: 1 1 auto; min-height: 36px; padding: 7px 12px; border: 1px solid var(--edge); border-radius: 9px; background: var(--raise); font-size: 13px; font-weight: 600; }
.btn:hover { border-color: var(--ivory); }
.btn.on { border: 2px solid var(--gold); padding: 6px 11px; }
.btn.primary { border-color: var(--gold); background: var(--gold); color: var(--gold-ink); }
.btn.primary:hover { filter: brightness(1.07); }
.btn:disabled { opacity: .5; cursor: default; filter: none; }
.link { align-self: flex-start; min-width: 24px; min-height: 24px; padding: 2px 0; border: 0; background: none; color: var(--ivory); font-size: 13px; text-decoration: underline; text-underline-offset: 3px; }
.link:hover { color: var(--gold); }
.link:disabled { opacity: .5; cursor: default; }

.rank { display: flex; gap: 3px; }
.rank i { --sq: var(--raise); width: 14px; height: 14px; border-radius: 2px; background: var(--sq); animation: step 1.6s infinite; }
.rank i:nth-child(even) { --sq: var(--line); }
@keyframes step { 12% { background: var(--gold); } 34% { background: var(--sq); } }
.clock { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.clock > .live { flex: 1; }
.timer { color: var(--dim); font-variant-numeric: tabular-nums; white-space: nowrap; }
.timer:empty { display: none; }
.lead { font-weight: 600; }
.kicker { color: var(--gold); font-size: 13px; font-weight: 600; }

/* Guess first: a quiet box under the wait, in the same family as Queen's note on a played move */
.guess { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px 12px; border: 1px solid var(--line); border-radius: 9px; background: var(--raise); }
.guess label { font-size: 13px; font-weight: 600; }
.guess .btn { flex: none; background: var(--ink); }
.field { flex: 1 1 120px; min-width: 0; min-height: 36px; padding: 0 11px; border: 1px solid var(--edge); border-radius: 9px; background: var(--ink); font: 16px/1 var(--serif); }
.field::placeholder { color: var(--dim); opacity: 1; }
.field[aria-invalid="true"] { border-color: var(--amber); }
.guess .sub { font-size: 12px; line-height: 1.45; }
.guess .sub.bad { color: var(--amber); }
.guess .sub.done { color: var(--ivory); font-size: 13px; }
.retry { color: var(--dim); font-size: 13px; font-variant-numeric: tabular-nums; }

.caveat { display: flex; flex-direction: column; gap: 4px; padding-left: 10px; border-left: 3px solid var(--amber); color: var(--amber); font-size: 13px; }
.md { line-height: 1.6; overflow-wrap: anywhere; }
.md > * + * { margin-top: 10px; }
.md h4 { margin-top: 16px; color: var(--gold); font-size: 13px; font-weight: 600; }
.md h4:first-child { margin-top: 0; }
.md ul, .md ol { padding-left: 22px; }
.md li + li { margin-top: 4px; }
.md code { padding: 1px 5px; border-radius: 4px; background: var(--raise); font: inherit; }
summary { min-height: 24px; color: var(--dim); font-size: 13px; cursor: pointer; }
.raw { color: var(--dim); font-size: 12px; overflow-wrap: anywhere; }

/* The answer card (docs/output-format.md) */
.card { display: flex; flex-direction: column; gap: 14px; overflow-wrap: anywhere; }
.card h4 { margin-bottom: 4px; color: var(--gold); font-size: 13px; font-weight: 600; }
.est { display: flex; align-items: center; gap: 12px; }
.est p { line-height: 1.35; }
.moves + .sub { display: block; }
.chip { flex: none; min-width: 62px; padding: 3px 9px; border: 1px solid var(--ivory); border-radius: 7px; text-align: center; font: 500 17px/1.4 var(--serif); font-variant-numeric: tabular-nums; }
.chip.w { background: var(--ivory); color: var(--ink); } /* White is ahead: a light chip, so the sign is never the only cue */
.why { padding-left: 18px; }
.why li { line-height: 1.45; }
.why li::marker { color: var(--gold); }
.why li + li { margin-top: 5px; }
.moves { font: 15px/1.7 var(--serif); }
.moves span { display: inline-block; margin-right: 8px; white-space: nowrap; } /* a move number never wraps away from its moves */
.moves b { color: var(--gold); font-weight: 600; }
.ply { margin: 0 -1px; padding: 0 2px; border: 0; border-radius: 4px; background: none; }
.ply:hover { background: var(--line); }
.ply.on, .ply.on b { background: var(--gold); color: var(--gold-ink); }

/* The mini board: the asked position beside its main line. Lavender squares from the panel's own palette, filled
   glyphs coloured per side, a gold arrow for Queen's move and gold squares for a move played from the line. */
.pos { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 12px 14px; }
.pos > :not(svg) { flex: 1 1 110px; min-width: 0; }
.board { flex: none; width: 176px; height: 176px; border-radius: 6px; box-shadow: 0 0 0 1px var(--line); user-select: none; }
.board .lt { fill: #c5bdd0; }
.board .dk { fill: #8a7e9d; }
.board .hi { fill: var(--gold); opacity: .72; }
.board text { font: 18px/1 "Apple Symbols", "Segoe UI Symbol", "Noto Sans Symbols2", "DejaVu Sans", sans-serif; text-anchor: middle; dominant-baseline: central; paint-order: stroke; stroke-linejoin: round; }
.board .pw { fill: #fbf7ee; stroke: #19141f; stroke-width: 1.3px; }
.board .pb { fill: #19141f; stroke: rgba(251, 247, 238, .38); stroke-width: .9px; }
.board .arrow { fill: var(--gold); stroke: var(--gold-ink); stroke-width: 1px; stroke-linejoin: round; opacity: .93; }
.hint { margin-top: 6px; color: var(--dim); font-size: 12px; line-height: 1.45; }

/* Glossary: a dotted underline, and one tooltip that follows the pointer or the keyboard focus */
.term { border-radius: 3px; text-decoration: underline dotted var(--edge); text-underline-offset: 3px; cursor: help; }
.term:hover, .term:focus-visible { text-decoration-color: var(--gold); }
.tip { position: fixed; z-index: 1; width: max-content; max-width: 250px; padding: 5px 0; }
.tip p { padding: 7px 10px; border: 1px solid var(--edge); border-radius: 8px; background: var(--raise); box-shadow: 0 6px 18px rgba(8, 4, 12, .5); font-size: 12.5px; line-height: 1.4; }
.cands { display: flex; flex-direction: column; gap: 10px; padding: 0; list-style: none; }
.cand > div, .played > div { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
.cand p, .played p { font-size: 13.5px; line-height: 1.45; }
.mv { font: 15px/1.45 var(--serif); }
.tag { padding: 0 7px; border: 1px solid var(--edge); border-radius: 9px; color: var(--dim); font-size: 11.5px; font-weight: 600; line-height: 18px; white-space: nowrap; }
.tag.good { border-color: var(--ivory); color: var(--ivory); }
.tag.bad { border-color: var(--amber); color: var(--amber); }
.played { padding: 10px 12px; border: 1px solid var(--line); border-radius: 9px; background: var(--raise); }
.played h4 { margin: 0; }
.played p { margin-top: 4px; }
.played .row { margin-top: 10px; }
.played .btn { background: var(--ink); }
.full { padding-top: 12px; border-top: 1px solid var(--line); }
.full .md { margin-top: 8px; font-size: 13.5px; }
.note { margin-top: -8px; color: var(--dim); font-size: 12px; line-height: 1.45; }
.rate { display: flex; align-items: flex-start; gap: 8px; padding-top: 10px; border-top: 1px solid var(--line); color: var(--dim); font-size: 12.5px; }
.rate p { flex: 1; padding-top: 5px; }
.rate a { color: var(--ivory); text-underline-offset: 3px; }
.rate a:hover { color: var(--gold); }

@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
@media (forced-colors: active) {
  .fab, .panel, .btn, .icon { border: 1px solid ButtonText; }
  .btn.on, .btn.primary { border-width: 3px; }
  .disc, .rank { display: none; }
  .chip, .tag, .played, .guess, .tip p { border: 1px solid CanvasText; }
  .field { border: 1px solid ButtonText; }
  .board { forced-color-adjust: none; } /* a picture: the two sides keep their own colours */
  .ply.on, .ply.on b { background: Highlight; color: HighlightText; }
}
`;

  const NAME = { w: "White", b: "Black" };
  const SERVER = { boneyland: "boneyland/queen-pawn-8", "hugging-apps": "hugging-apps/queen-pawn-8", custom: "your custom server" };
  const SOURCE = { fen: "from the page's FEN", lastmove: "detected from the last move", moves: "from the move list" };
  const GATES = {
    in_progress: ["Available after the game ends", "Ask Queen stays off while a game is being played, whether you are playing or watching."],
    variant: ["Queen only knows standard chess", "Chess960 and other variants aren't supported."],
    puzzle: ["Queen isn't available on puzzles", "Puzzles are for solving on your own."],
    unknown_context: ["Queen isn't available on this page", "It works on finished games, Game Review, analysis boards and studies."],
    none: ["No board on this page", "Open a finished game, Game Review, an analysis board or a study."],
  };
  // code: [headline, one sentence, the one primary action, what the action does]
  const ERRORS = {
    quota: ["The free quota is used up", "Queen's free servers answer only a few questions per visitor, and a free Hugging Face token raises that limit.", "Add a free Hugging Face token", "token"],
    token_rejected: ["Your token was rejected", "The server refused the Hugging Face token saved in Settings, so replace it or remove it.", "Open Settings", "token"],
    unreachable: ["Can't reach Queen's server", "The connection failed before an answer arrived.", "Try again", "retry"],
    asleep: ["Queen's server is waking up", "Free servers sleep when nobody is asking and take a minute or two to start.", "Try again", "retry"],
    timeout: ["Queen took too long", "No answer arrived in time, which happens when the free servers are busy.", "Try again", "retry"],
    busy: ["Queen's servers are busy", "Too many questions are waiting right now, so give it a minute.", "Try again", "retry"],
    game_over: ["The game is over here", "This position is checkmate or stalemate, so there is no move to find.", "Back to the position", "dismiss"],
    bad_request: ["Queen can't reply to this move", "The move doesn't fit the position read from the page, so nothing was sent.", "Back to the position", "dismiss"],
    bad_response: ["The server's format changed", "Check for an update to Ask Queen.", "Try the other server", "other"],
    cancelled: ["The question was stopped", "It ended before Queen answered.", "Try again", "retry"],
    extension_reloaded: ["Ask Queen was updated", "This tab is still running the old version, which no longer works.", "Reload this page", "reload"],
    all_unavailable: ["Both servers are unavailable", "Neither of Queen's free servers answered, so try again later or set up your own server.", "Try again", "retry"],
    unknown: ["Queen couldn't answer", "Something unexpected went wrong.", "Try again", "retry"],
  };
  const errorCopy = (code, fromMoves, reason) =>
    code === "busy" && reason === "other_tab" ? ["Another tab is already asking Queen", "Queen answers one question at a time, so wait for that one to finish.", "Try again", "retry"]
    : code === "illegal_position" ? (fromMoves
      ? ["Queen can't use this position", "The server rejected the moves it was sent, so Queen can work from the pieces instead.", "Work from the pieces", "pieces"]
      : ["Queen can't use this position", "The server says the position on the board isn't legal, often because the side to move is wrong.", "Back to the position", "dismiss"])
    : code === "mismatch" ? ["Queen analysed a different position", "Its answer was for another position, so it isn't shown.", ...(fromMoves ? ["Work from the pieces", "pieces"] : ["Ask again", "fresh"])]
    : ERRORS[code] || ERRORS.unknown;

  // The launcher's states while the panel is closed: [its text, what its polite status region says]
  const BADGE = { thinking: ["Thinking…", ""], ready: ["Answer ready", "Queen's answer is ready."], failed: ["Couldn't answer", "Queen couldn't answer."] };
  const STALE = "The board has moved. This answer is for the earlier position.";
  const flip = (s) => (s === "w" ? "b" : "w");
  const h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "tid") el.setAttribute("data-testid", v);
      else if (k === "role" || k.includes("-")) el.setAttribute(k, v);
      else el[k] = v;
    }
    for (const k of kids.flat()) if (k != null && k !== false && k !== "") el.append(k); // one by one: no limit on how many
    return el;
  };
  const deco = (className, textContent = "") => h("span", { className, "aria-hidden": "true", textContent });
  const disc = (s) => deco(s === "w" ? "disc w" : "disc");
  const row = (...kids) => h("div", { className: "row" }, ...kids);

  // Markdown subset (headings, lists, bold, italic, code; no links or images), built as DOM nodes. The output
  // holds only p, ul, ol, li[value], h4, strong, em and code. Model text enters the page through text() and
  // nowhere else, so nothing in it can become markup: this file has no HTML-parsing sink.
  const text = (s) => document.createTextNode(s);
  // The glossary (content/glossary.js) cuts Queen's text at chess terms and moves. Each piece still enters through
  // text(); a term or move is wrapped in a span that carries its plain-words explanation, the first time it appears.
  let seen = null; // the terms explained so far in the text being built; null: the glossary is off
  const tips = new WeakMap(); // term span -> the tooltip's text
  const words = (s) => (!seen ? [text(s)] : G.split(s, seen).map((part) => {
    if (typeof part === "string") return text(part);
    const el = h("span", { className: "term", role: "term", tabIndex: 0, "aria-description": part.tip }, text(part.text));
    tips.set(el, part.san ? `${part.text}: ${part.tip}` : part.tip);
    return el;
  }));
  const inline = (s) => { // a loop, not recursion along the line, so a very long paragraph can't overflow the stack
    const out = [], mark = /`([^`]+)`|\*\*(.+?)\*\*|(?<![*\w])\*(?!\s)([^*]+?)\*(?!\w)/g;
    const plain = (t) => { for (const node of words(t)) out.push(node); };
    let last = 0;
    for (let m; (m = mark.exec(s)); last = mark.lastIndex) {
      if (m.index > last) plain(s.slice(last, m.index));
      out.push(m[1] != null ? h("code", {}, words(m[1])) : m[2] != null ? h("strong", {}, inline(m[2])) : h("em", {}, inline(m[3])));
    }
    if (last < s.length) plain(s.slice(last));
    return out;
  };
  const md = (source) => {
    const out = [];
    let block = null; // { tag: "p" | "ul" | "ol", items }
    const flush = () => {
      if (!block) return;
      out.push(block.tag === "p" ? h("p", {}, inline(block.items.join(" ")))
        : h(block.tag, {}, block.items.map(([n, t]) => {
          const li = h("li", {}, inline(t));
          if (n) li.setAttribute("value", n); // the only attribute the renderer writes, always digits
          return li;
        })));
      block = null;
    };
    const add = (tag, item) => {
      if (block?.tag !== tag) { flush(); block = { tag, items: [] }; }
      block.items.push(item);
    };
    for (const raw of String(source).replace(/<\/?(?:PIECE|SQUARE)_[^>\s]*>/g, "").split(/\r?\n/)) {
      const line = raw.trim();
      let m;
      if (!line || /^([-*_])\1{2,}$/.test(line)) flush();
      else if ((m = /^#{1,6}\s+(.+)$/.exec(line))) { flush(); out.push(h("h4", {}, inline(m[1]))); }
      else if ((m = /^(?:\*\*)?([A-Z][A-Z_ ]{2,24}):(?:\*\*)?\s*(.*)$/.exec(line))) {
        flush(); // "KEY_IDEAS:" -> a small heading "KEY IDEAS"; the rest of the line starts a paragraph. Never recased,
        out.push(h("h4", {}, text(m[1].replace(/_/g, " ")))); // so the background's token guard sees the letters shown
        if (m[2]) add("p", m[2]);
      }
      else if ((m = /^[-*•]\s+(.+)$/.exec(line))) add("ul", [0, m[1]]);
      else if ((m = /^(\d{1,4})[.)]\s+(.+)$/.exec(line))) add("ol", [m[1], m[2]]); // keeps the number: "14. Bg5" stays 14
      else add("p", line);
    }
    flush();
    return out;
  };

  // --- shell ---
  host.setAttribute("data-testid", "aq-host");
  const root = host.attachShadow({ mode: "open" });
  const fabText = h("span", { textContent: "Ask Queen" });
  const fab = h("button", { tid: "aq-launcher", className: "fab", hidden: true, onclick: openPanel }, deco("glyph", "♛︎"), fabText);
  const fabLive = h("div", { tid: "aq-launcher-live", className: "sr pin", role: "status" }); // says when an answer arrives while the panel is closed
  const askBox = h("section", { tid: "aq-ask", className: "ask" });
  // Live regions are persistent and start empty: text written into a region that already exists is announced.
  const statusBox = h("div", { tid: "aq-status", className: "live", role: "status" }); // thinking text, result headline
  const alertBox = h("div", { tid: "aq-error", className: "live", role: "alert" });    // error headline and sentence
  const live = h("div", { tid: "aq-live", className: "sr", role: "status" });           // gate and "board has moved" notes
  const pre = h("div", { className: "slot pre" }), timerSlot = h("div", { className: "timer" }), post = h("div", { className: "slot" });
  const outBox = h("section", { tid: "aq-out", className: "out", hidden: true, tabIndex: -1 },
    pre, h("div", { className: "clock" }, statusBox, timerSlot), alertBox, post);
  const body = h("div", { className: "body" }, live, askBox, outBox);
  const dockBtn = h("button", { tid: "aq-dock", className: "icon", onclick: toggleDock }, deco("", "←"));
  const setBtn = h("button", { tid: "aq-settings", className: "link", textContent: "Settings", onclick: () => openSettings() });
  const keyHint = h("span", { tid: "aq-shortcut", className: "kbd", hidden: true, title: "Opens Ask Queen. Change it at chrome://extensions/shortcuts" });
  const tip = h("div", { tid: "aq-tip", className: "tip", "aria-hidden": "true", hidden: true }, h("p")); // screen readers get aria-description
  const panel = h("div", { tid: "aq-panel", className: "panel", hidden: true, tabIndex: -1, role: "dialog", "aria-label": "Ask Queen" },
    h("div", { className: "head" }, h("h2", {}, deco("glyph", "♛︎"), "Ask Queen"), dockBtn, setBtn,
      h("button", { tid: "aq-close", className: "icon", "aria-label": "Close", onclick: closePanel }, deco("", "×"))),
    body,
    h("div", { tid: "aq-footer", className: "foot" }, h("span", { textContent: "Queen is a language model on community servers. Explanations can be wrong." }), keyHint),
    tip);
  // The one tooltip, for the term under the pointer or, failing that, the term with keyboard focus. It sits against
  // the term (above it when there is room) and stays while the pointer is on it.
  const termAt = (node) => node?.closest?.(".term") || null;
  function showTip(el = termAt(root.activeElement)) {
    tip.hidden = !el;
    if (!el) return;
    tip.firstChild.textContent = tips.get(el) || "";
    const r = el.getBoundingClientRect(), p = panel.getBoundingClientRect(), t = tip.getBoundingClientRect();
    tip.style.top = `${r.top - t.height >= 4 ? r.top - t.height : r.bottom}px`;
    tip.style.left = `${Math.max(p.left + 8, Math.min(r.left + r.width / 2 - t.width / 2, p.right - 8 - t.width))}px`;
  }
  body.addEventListener("mouseover", (e) => { if (termAt(e.target)) showTip(termAt(e.target)); });
  body.addEventListener("mouseout", (e) => { if (termAt(e.target) && !tip.contains(e.relatedTarget)) showTip(); });
  tip.addEventListener("mouseleave", () => showTip());
  body.addEventListener("focusin", () => showTip());
  body.addEventListener("focusout", () => showTip(null));
  body.addEventListener("scroll", () => showTip(null), { passive: true });
  try { // a constructed sheet isn't subject to the site's style CSP
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
  } catch { root.append(h("style", { textContent: CSS })); }
  root.append(fab, fabLive, panel);
  document.documentElement.append(host);

  // --- state ---
  let pos = null;       // the last AQ.readPosition()
  let side = null;      // side to move for the board fallback: "w" | "b" | null
  let useBoard = false; // the user chose to work from the pieces after a failed move-list ask
  let note = "";        // why the last click sent nothing
  let gateText = "";    // the gate message, for the hidden status region
  let prefs = null;     // { firstUseSeen, dock, askRating, guessFirst, glossary }, kept by the background
  let shown = null;     // the result or error on screen: { ctx, error } or { ctx, banner, reask, lock }
  let unseen = false;   // that result or error arrived while the panel was closed
  let prevFocus = null, path = location.pathname;
  let reqId = 0, port = null, timer = null, retryTimer = null, asking = null; // asking: the ctx of the ask in flight

  const dead = () => { try { return !chrome.runtime?.id; } catch { return true; } };
  const bg = async (msg) => { try { return await chrome.runtime.sendMessage(msg); } catch { return null; } };
  const read = () => { try { return AQ.readPosition(); } catch { return null; } };
  const key = (p) => (p ? p.snapshotKey || JSON.stringify(p) : "");
  const left = () => location.pathname !== path && ((path = location.pathname), true); // the page was navigated since the last look
  const focusable = (el) => !!el && el !== document.body && el.isConnected && !el.disabled && !el.closest("[inert]") && el.getClientRects().length > 0;

  async function loadPrefs() {
    prefs = { firstUseSeen: false, dock: "right", ...(await bg({ type: "getPrefs" })) };
    applyDock();
    applyShortcut();
  }
  // The shortcut hint shows the key the user really has, which only the background can read. It is written the
  // way the platform writes it (⌥Q on a Mac, Alt+Q elsewhere). With no key bound there is no hint.
  const MAC_KEYS = { Alt: "⌥", Option: "⌥", Ctrl: "⌃", MacCtrl: "⌃", Control: "⌃", Command: "⌘", Cmd: "⌘", Shift: "⇧" };
  const ARIA_KEYS = { "⌥": "Alt", "⌃": "Control", "⌘": "Meta", "⇧": "Shift", Ctrl: "Control", MacCtrl: "Control", Command: "Meta", Cmd: "Meta", Option: "Alt" };
  function applyShortcut() {
    const keys = typeof prefs.shortcut === "string" ? prefs.shortcut.match(/[⌥⌃⌘⇧]|[^+⌥⌃⌘⇧\s]+/g) || [] : [];
    const mac = /Mac/.test(navigator.platform);
    const shown = mac ? keys.map((k) => MAC_KEYS[k] || k).join("") : keys.join("+");
    keyHint.hidden = !shown;
    keyHint.replaceChildren(h("span", { className: "sr", textContent: "Keyboard shortcut: " }), shown);
    fab.title = shown ? `Ask Queen (${shown})` : "";
    if (shown) fab.setAttribute("aria-keyshortcuts", keys.map((k) => ARIA_KEYS[k] || k).join("+"));
    else fab.removeAttribute("aria-keyshortcuts");
  }
  function applyDock() {
    const left = prefs.dock === "left";
    for (const el of [fab, panel]) el.classList.toggle("left", left);
    dockBtn.firstChild.textContent = left ? "→" : "←";
    dockBtn.title = `Move the panel to the ${left ? "right" : "left"}`;
    dockBtn.setAttribute("aria-label", dockBtn.title);
  }
  const savePrefs = (change) => { Object.assign(prefs, change); bg({ type: "setPrefs", prefs }); };
  function toggleDock() {
    savePrefs({ dock: prefs.dock === "left" ? "right" : "left" });
    applyDock();
  }
  const openSettings = (hash) => bg({ type: "openOptions", ...(hash && { hash }) }); // "token": straight to the token guide

  // --- following the page ---
  // Closed: one layout-free AQ.gate() call a second, and only while the tab is visible. The interval is cleared
  // when the tab is hidden or the panel is open. AQ.confirm() checks the gate's evidence once when the gate flips
  // to open or the address changes (and again after 1, 2, 4, 8 and 16 s while a page is still loading), never on a
  // steady tick. The launcher shows only when both agree. AQ.readPosition() runs only when the panel opens, while
  // it is open, and at each click.
  let ticker = 0, prefsReady = null, confirmed = false, tries = 0, wait = 0, href = "", opening = false;
  const unconfirm = () => { confirmed = false; tries = wait = 0; };
  async function showLauncher() {
    if (document.hidden) return;
    let g = null;
    try { g = AQ.gate(); } catch {}
    const open = !!g && g.hasBoard === true && g.gate === null; // anything else fails closed
    // Closed, with an ask in flight or an answer kept: a page that is no longer allowed drops both, as the open panel
    // does. Leaving the page aborts the ask, and the launcher stops saying that an answer is ready.
    if (panel.hidden && (port || shown)) {
      if (!open) cancel();
      else if (left()) { if (port) cancel(); unseen = false; badge(); }
    }
    if (!open || href !== location.href) unconfirm();
    href = location.href;
    if (open && !confirmed && tries < 6 && --wait <= 0) {
      try { confirmed = AQ.confirm() === true; } catch { confirmed = false; }
      wait = 2 ** tries++;
    }
    if (open && confirmed && !prefs) await (prefsReady ||= loadPrefs());
    fab.hidden = !(open && confirmed) || !panel.hidden || opening; // opening: a tick during openPanel's await
  }
  function watch() {
    const on = panel.hidden && !document.hidden;
    if (on === !!ticker) return;
    if (on) ticker = setInterval(showLauncher, 1000);
    else { clearInterval(ticker); ticker = 0; }
  }
  // Open: a debounced MutationObserver, at most 4 reads a second, each within 250 ms of the change.
  let due = 0, lastRead = 0, moving = 0, reading = false; // reading: the board is mid-move
  const watcher = new MutationObserver(schedule);
  function schedule() {
    if (due || document.hidden || panel.hidden) return;
    due = setTimeout(() => {
      due = 0;
      lastRead = Date.now();
      if (panel.hidden) return;
      const p = read(), was = reading;
      // Mid-move the adapter reports an unreadable board. Say "Reading the board…" at once, keep the last view,
      // and look again; after about a second of that, show the board as unreadable.
      reading = p?.gate === null && location.pathname === path && p.board?.reason === "The board is moving" && moving++ < 4;
      if (reading) { if (!was) render(); return schedule(); }
      moving = 0;
      if (was && key(p) === key(pos)) render(); else sync(p);
    }, Math.max(100, 250 - (Date.now() - lastRead)));
  }
  function sync(p = read(), why = "") {
    if (left() && port) cancel(); // navigation aborts the ask
    const moved = key(p) !== key(pos);
    if (!moved && !why) return;
    if (moved) { side = p?.board?.side ?? null; useBoard = false; if (shown?.error) cancel(); } // an error about a position that is gone
    pos = p;
    note = why;
    render();
  }
  document.addEventListener("visibilitychange", () => { watch(); if (!document.hidden) panel.hidden ? showLauncher() : schedule(); });
  fab.addEventListener("focus", (e) => { prevFocus = e.relatedTarget; });
  // The keyboard shortcut reaches this tab from the background. It opens the panel only where the launcher would
  // show, and puts focus on the primary action.
  chrome.runtime.onMessage?.addListener((m, sender) => {
    if (sender?.id !== chrome.runtime.id) return;
    // A token was just saved in Settings and this tab's last ask ran out of quota: ask again, through ask(), so a
    // board that has moved still sends nothing. Any other error, or none, is left alone.
    if (m?.type === "tokenSaved" && shown?.error && outBox.dataset.code === "quota") again(shown.ctx, { said: "Token saved. Asking again…" });
    if (m?.type !== "openPanel") return;
    (async () => {
      if (panel.hidden) {
        if (document.hidden || read()?.gate !== null) return;
        if (!host.contains(document.activeElement)) prevFocus = document.activeElement;
        await openPanel();
      }
      (askBox.querySelector(".btn.primary:not(:disabled)") || panel).focus();
    })();
  });
  watch();
  showLauncher();

  // The launcher while the panel is closed. An ask in flight shows as thinking, then an answer or error that arrived
  // meanwhile is flagged until the panel is opened. Nothing is written unless the state changes.
  function badge() {
    const state = !panel.hidden ? "" : port ? "thinking" : !unseen ? "" : outBox.dataset.state === "error" ? "failed" : "ready";
    if ((fab.dataset.state || "") === state) return;
    const [label, said] = BADGE[state] || ["Ask Queen", ""];
    fab.dataset.state = state;
    fabText.textContent = label;
    if (state) fab.setAttribute("aria-label", `Ask Queen: ${label}`); else fab.removeAttribute("aria-label");
    fabLive.textContent = said;
  }

  async function openPanel() {
    fab.hidden = opening = true;
    try { await loadPrefs(); } finally { opening = false; } // every time: the shortcut may have been bound since the page loaded
    if (left() && port) cancel(); // navigated while closed, before a launcher tick saw it
    const news = unseen; // an answer or error that arrived while the panel was closed: focus goes to it
    unseen = false;
    pos = read();
    side = pos?.board?.side ?? null;
    useBoard = reading = false;
    note = "";
    moving = 0;
    panel.hidden = false;
    badge();
    watch();
    render();
    (news && !outBox.hidden ? outBox : panel).focus();
    watcher.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  }
  async function closePanel() {
    if (panel.hidden) return;
    watcher.disconnect();
    root.activeElement?.blur();
    panel.hidden = true;
    badge(); // an ask in flight keeps running, and the launcher says so; a finished answer stays for next time
    countdown(); // stops a retry countdown: nothing is written while the panel is closed
    watch();
    unconfirm(); // the page may have changed while the panel was open
    await showLauncher();
    // Focus order: the launcher, else what had focus before the panel opened, else the page body.
    if (!fab.hidden) fab.focus();
    else if (focusable(prevFocus)) prevFocus.focus();
  }

  // --- views ---
  function render() {
    if (panel.hidden) return;
    const focus = askBox.contains(root.activeElement) ? root.activeElement.dataset.testid || "" : null;
    const gate = !pos ? "none" : pos.gate === null ? null : pos.gate || "unknown_context"; // anything unexpected fails closed
    const view = dead() ? "reloaded" : gate ? "gated" : prefs.firstUseSeen ? "ask" : "notice";
    panel.dataset.view = view;
    gateText = "";
    setBtn.hidden = dockBtn.hidden = view === "gated"; // the header's Close is the only action there
    if (view === "reloaded") { askBox.replaceChildren(); askBox.dataset.state = view; showError({ code: "extension_reloaded" }); }
    else if (view === "gated") {
      cancel(); // abort the ask and remove any answer
      const [title, sub] = GATES[gate] || GATES.unknown_context;
      gateText = `${title}. ${sub}`;
      askBox.dataset.state = `gated-${gate}`;
      askBox.replaceChildren(h("div", {}, h("h3", { tid: "aq-gate", textContent: title }), h("p", { className: "sub", textContent: sub })));
    }
    else if (view === "notice") {
      askBox.dataset.state = view;
      askBox.replaceChildren(
        h("h3", { textContent: "Before your first question" }),
        h("p", { tid: "aq-notice", textContent: "Ask Queen sends the position and the moves that led to it to free community servers on Hugging Face: boneyland/queen-pawn-8, with hugging-apps/queen-pawn-8 as the backup. They aren't run by Chess.com, Lichess, Princeton, Hugging Face or this extension's author, and the people who run them can see what is sent." }),
        h("p", { textContent: "Nothing else leaves your browser: no username, game link, clock or chat. If you add a Hugging Face token in Settings, it goes to those servers too." }),
        h("p", { textContent: "Answers are kept on this device for up to 30 days, so a repeat question opens at once. You can clear them in Settings." }),
        h("a", { tid: "aq-privacy-link", className: "link", href: PRIVACY_URL, target: "_blank", rel: "noopener noreferrer", textContent: "Privacy policy (opens in a new tab)" }),
        row(h("button", { tid: "aq-notice-ok", className: "btn primary", textContent: "Got it", onclick: () => { savePrefs({ firstUseSeen: true }); render(); panel.focus(); } })));
    }
    else renderAsk();
    if (focus !== null) (askBox.querySelector(`[data-testid="${focus}"]:not(:disabled)`) || panel).focus();
    refreshStale();
    countdown(); // an error's retry pause, recomputed now that it can be seen
  }

  // Board fallback FEN: the page's exact FEN when it has one, otherwise the scan with its disclosed guesses.
  const boardFen = (b, s) => {
    const f = b.fen6 ? b.fen6.split(" ") : [b.placement, b.side, b.castle || "-", b.ep || "-", "0", "1"];
    if (f[1] !== s) { f[1] = s; f[3] = "-"; } // the user's side: an en-passant square no longer applies
    return f.join(" ");
  };

  // The click-time snapshot the answer is checked against. When the page gave an exact FEN, its castling and
  // en-passant fields go along, so an answer with different rights is caught too.
  const snap = (b, s, exact) => ({ placement: b.placement, side: s, ...(b.fen6 && { castle: exact.split(" ")[2], ep: exact.split(" ")[3] }) });

  // The one place a request is built, so a button's label and what it sends can't drift apart.
  // Returns { label, msg, ctx } for the position on screen, or null when that ask isn't available.
  function build(mode) {
    const b = pos?.board;
    if (!pos || pos.gate !== null || !b?.valid) return null;
    const m = !useBoard && pos.root && pos.moves;
    if (m) {
      const fen = pos.root.fen, n = m.length, rootSide = fen.split(" ")[1], toMove = n % 2 ? flip(rootSide) : rootSide;
      if (mode === "explain" ? !n : n && m[n - 1].includes("#")) return null; // nothing to explain, or the game is over
      const lastLabel = n && C.moveLabel(m[n - 1], fen, n - 1);
      // Queen's reply to the last move: the same position and move as Explain, and Queen's move in the position after
      // it. The background plays the move and asks; the answer is for the board as it stands, with `toMove` to move.
      if (mode === "reply") return n ? {
        label: `See Queen's reply to ${lastLabel}`,
        msg: { mode, fen, moves: m.slice(0, -1).join(" "), played: m[n - 1], snapshot: snap(b, toMove, b.fen6) },
        ctx: { mode, played: m[n - 1], fromMoves: true, who: toMove, replyTo: lastLabel, lab: (san) => C.moveLabel(san, fen, n), what: `Position after ${lastLabel}` },
      } : null;
      const before = mode === "explain" ? m.slice(0, -1) : m, played = mode === "explain" ? m[n - 1] : null;
      return {
        label: played ? `Would Queen play ${lastLabel}?` : `Queen's move for ${NAME[toMove]}`,
        msg: { mode, fen, moves: before.join(" "), played, snapshot: snap(b, toMove, b.fen6) },
        ctx: { mode, played, fromMoves: true, who: played ? flip(toMove) : toMove, lab: (san) => C.moveLabel(san, fen, before.length),
          what: played ? `Position before ${lastLabel}` : n ? `Position after ${lastLabel}` : startName() },
      };
    }
    if (mode !== "best" || !side) return null;
    const fen = boardFen(b, side);
    return {
      label: `Queen's move for ${NAME[side]}`,
      msg: { mode, fen, moves: "", played: null, snapshot: snap(b, side, fen) },
      // A scanned board has placeholder clocks ("0 1"), so its headline move is shown without an invented move number.
      ctx: { mode, played: null, fromMoves: false, who: side, bare: !b.fen6, lab: (san) => (b.fen6 ? C.moveLabel(san, fen, 0) : san), what: b.fen6 ? "Position on the board" : "Position on the board (move numbers unknown)" },
    };
  }
  const startName = () => (pos.root.source === "standard" ? "Starting position" : "Custom starting position");

  function renderAsk() {
    const b = pos.board, kids = [], explain = build("explain"), best = build("best");
    const head = (title, sub, s) => kids.push(h("div", {}, h("h3", {}, s && disc(s), title), sub && h("p", { className: "sub", textContent: sub })));
    const btn = (q, tid, primary) => q && h("button", { tid, className: primary ? "btn primary" : "btn", textContent: q.label, onclick: () => ask(q.msg.mode) });
    let state = "board";
    if (note) kids.push(h("p", { tid: "aq-changed", className: "caveat", textContent: note }));
    if (reading) kids.push(h("p", { tid: "aq-reading", className: "sub", textContent: "Reading the board…" })); // and the asks are switched off below
    if (!b?.valid) {
      state = "unreadable";
      head("Can't read this board", "The pieces don't make a legal position right now. Step to another move, or wait for the pieces to settle.");
    } else if (pos.root && pos.moves && !useBoard) {
      const m = pos.moves, n = m.length, rootSide = pos.root.fen.split(" ")[1], toMove = n % 2 ? flip(rootSide) : rootSide;
      if (n) {
        state = best ? "move" : "mate";
        head(C.moveLabel(m[n - 1], pos.root.fen, n - 1), `${NAME[flip(toMove)]} played this.${best ? ` ${NAME[toMove]} is to move.` : ""}`, flip(toMove));
        kids.push(row(btn(explain, "aq-explain", true), btn(best, "aq-best")),
          // Said before the wait: what an answer can and can't be.
          h("p", { tid: "aq-expect", className: "sub", textContent: `Queen always explains its own move. It comments on ${C.stripSan(m[n - 1])} only if it considered it.` }));
        if (!best) kids.push(h("p", { tid: "aq-game-over", textContent: "The game is over here: it is checkmate, so there is no next move to find." }));
      } else {
        state = "start";
        head(startName(), `No moves yet. ${NAME[toMove]} is to move.`, toMove);
        kids.push(row(btn(best, "aq-best", true)));
      }
    } else {
      const pick = (s) => () => { side = s; render(); };
      const guessedEp = !b.fen6 && side === b.side && /^[a-h][36]$/.test(b.ep || ""); // the scan's en-passant square, if it will be sent
      head("Position on the board");
      kids.push(pos.crossCheck?.ok === false
        ? h("p", { tid: "aq-disagree", className: "caveat", textContent: "The move list and the board disagree, so Queen will work from the pieces." })
        : h("p", { className: "sub", textContent: useBoard ? "Queen will work from the pieces, not the move list." : "The move list can't be used here, so Queen works from the pieces and can only give its move for this position." }));
      if (b.side) kids.push(h("p", { tid: "aq-side" }, disc(side), `${NAME[side]} to move `,
        h("span", { className: "sub", textContent: `(${side === b.side ? SOURCE[b.sideSource] || "detected" : "your choice"}) ` }),
        h("button", { tid: "aq-side-switch", className: "link", textContent: `Switch to ${NAME[flip(side)]}`, onclick: pick(flip(side)) })));
      else {
        state = "side-unknown";
        kids.push(h("p", { textContent: "Who is to move?" }), h("div", { className: "row", role: "group", "aria-label": "Side to move" }, ["w", "b"].map((s) =>
          h("button", { tid: `aq-side-${NAME[s].toLowerCase()}`, className: side === s ? "btn on" : "btn", "aria-pressed": String(side === s), onclick: pick(s) },
            side === s && deco("", "✓ "), `${NAME[s]} to move`))));
      }
      kids.push(row(btn(best, "aq-best", true) || h("button", { tid: "aq-best", className: "btn primary", textContent: "Queen's move", disabled: true })),
        (b.castleGuessed || guessedEp) && h("p", { tid: "aq-guesses", className: "sub", textContent: [
          b.castleGuessed && "Castling rights are a guess from where the kings and rooks stand.",
          guessedEp && `En passant on ${b.ep} is assumed from the last move.`].filter(Boolean).join(" ") }));
    }
    if (reading) for (const el of kids.flatMap((k) => (k ? [...k.querySelectorAll("button")] : []))) el.disabled = true; // nothing can be asked mid-move
    askBox.dataset.state = state;
    askBox.replaceChildren(...kids.filter(Boolean), h("button", { tid: "aq-reread", className: "link", textContent: "Read the board again", onclick: () => { sync(); render(); } }));
  }

  // --- request ---
  const fill = (el, kids) => el.replaceChildren(...[kids].flat(2).filter(Boolean));
  let cool = null; // a retry countdown: { until, go, label } for a pause the server asked for (`go` is the error's retry button), or { until, line, fire } before an automatic retry
  function show(state, { before, status, timer, alert, after }) {
    const focus = outBox.contains(root.activeElement);
    cool = null;
    clearTimeout(retryTimer);
    showTip(null);
    outBox.dataset.state = state;
    delete outBox.dataset.code;
    fill(pre, before);
    fill(statusBox, status);
    fill(timerSlot, timer);
    fill(alertBox, alert);
    fill(post, after);
    outBox.hidden = false;
    if (focus) outBox.focus();
    unseen = panel.hidden && state !== "thinking";
    badge();
  }
  function stop() {
    clearInterval(timer);
    try { port?.disconnect(); } catch {} // disconnecting is the cancel signal; the background aborts the fetch
    port = timer = asking = null;
  }
  function cancel() {
    reqId++;
    stop();
    shown = cool = null;
    unseen = false;
    clearTimeout(retryTimer);
    if (outBox.contains(root.activeElement)) panel.focus();
    showTip(null);
    outBox.hidden = true;
    for (const el of [pre, statusBox, timerSlot, alertBox, post]) el.replaceChildren();
    badge();
  }

  // Guess first: while Queen thinks about its own move, the user can type the move they would play. It is checked
  // against the legal moves of `fen` on this device, is never sent or stored, and can be changed until the answer
  // arrives. The field is a real form, so Enter works although the key guard keeps key events from page scripts.
  function guessBox(ctx, fen) {
    const HELP = "Write it like Nf3, exd5 or O-O. Your guess stays on this device.";
    const input = h("input", { tid: "aq-guess-input", id: "aq-guess-input", className: "field", type: "text", maxLength: 10, placeholder: "Your move",
      autocomplete: "off", autocapitalize: "off", spellcheck: false, enterKeyHint: "done", "aria-describedby": "aq-guess-said" });
    const label = h("label", { htmlFor: "aq-guess-input", textContent: "What would you play?" });
    const entry = row(input, h("button", { tid: "aq-guess-submit", className: "btn", textContent: "Guess" }));
    const said = h("p", { tid: "aq-guess-said", id: "aq-guess-said", className: "sub", role: "status" }); // help, a hint about a move that didn't fit, then the guess
    const change = h("button", { tid: "aq-guess-change", type: "button", className: "link", textContent: "Change my guess", onclick: () => { ctx.guess = null; draw(); input.focus(); } });
    const hint = (why) => { said.textContent = why || HELP; said.classList.toggle("bad", !!why); input.setAttribute("aria-invalid", String(!!why)); };
    function draw() {
      label.hidden = entry.hidden = !!ctx.guess;
      change.hidden = !ctx.guess;
      hint();
      said.classList.toggle("done", !!ctx.guess);
      if (ctx.guess) said.textContent = `You guessed ${C.stripSan(ctx.guess)}.`;
    }
    // Why the text isn't one legal move: nothing typed, two pieces that can make it, or no such move here.
    const why = (typed) => {
      const bare = (t) => t.replace(/^([KQRBN])[a-h1-8]{1,2}(?=x?[a-h][1-8])/, "$1").replace(/[^a-z0-9]/gi, "").toLowerCase();
      const same = typed && C.legalMoves(fen).filter((san) => bare(san) === bare(typed)).sort().slice(0, 2);
      return !typed ? "Type a move first, like Nf3."
        : same.length > 1 ? `More than one piece can make that move. Say which, like ${same.map(C.stripSan).join(" or ")}.`
        : `${typed} isn't a legal move here. Write it like Nf3, exd5 or O-O.`;
    };
    input.addEventListener("input", () => { if (said.classList.contains("bad")) hint(); });
    const box = h("form", { tid: "aq-guess", className: "guess", noValidate: true, onsubmit: (e) => {
      e.preventDefault();
      const typed = input.value.trim();
      ctx.guess = C.matchGuess(fen, typed);
      if (!ctx.guess) { hint(why(typed)); return input.focus(); }
      input.value = "";
      draw();
      change.focus();
    } }, label, entry, said, change);
    draw();
    // The answer is here: a move still in the field counts if it is exactly one legal move, and the guess is final.
    return { box, lock: () => { ctx.guess ||= C.matchGuess(fen, input.value.trim()); } };
  }

  // Click time: read the page again. If it no longer matches what the button was labelled from, show the new
  // position and send nothing. `said` replaces the first status line for a moment, `auto` counts the automatic
  // retries so far, and `guess` carries the user's guess over a retry.
  function ask(mode, { fresh = false, prefer, from = key(pos), said, auto = 0, guess = null } = {}) {
    const now = read();
    if (key(now) !== from || key(now) !== key(pos)) return sync(now, "The board has moved, so nothing was sent. Check the buttons and ask again.");
    const q = build(mode);
    if (!q) return render();
    const { msg, ctx } = q;
    // A repeat click on the very same ask is ignored. Any other ask aborts the one in flight and is sent anew.
    if (asking && !fresh && ["mode", "fen", "moves", "played"].every((k) => asking[k] === msg[k])) return;
    Object.assign(ctx, { key: from, side, useBoard, fen: msg.fen, moves: msg.moves, auto, guess });
    if (note) { note = ""; render(); }
    // The position Queen's move is for: where a guess is checked. No field when the game is over there.
    const asked = mode !== "explain" && prefs?.guessFirst !== false &&
      C.replay(msg.fen, [...(msg.moves ? msg.moves.split(" ") : []), ...(mode === "reply" ? [msg.played] : [])]);
    const guessing = asked && C.legalMoves(asked).length ? guessBox(ctx, asked) : null;

    stop();
    shown = null;
    asking = ctx;
    const id = ++reqId, t0 = Date.now();
    const secs = h("span", { tid: "aq-timer", textContent: "0 s" });
    const lead = h("p", { className: "lead", textContent: said || "Queen is thinking…" });
    if (said) setTimeout(() => { if (id === reqId && lead.textContent === said) lead.textContent = "Queen is thinking…"; }, 3000);
    const hint = h("p", { tid: "aq-wait", className: "sub", textContent: "Usually 15 to 60 seconds." });
    const wait = (state, text) => { outBox.dataset.state = state; hint.textContent = text; };
    show("thinking", {
      before: h("div", { className: "rank", "aria-hidden": "true" }, [...Array(8)].map((_, i) => h("i", { style: `animation-delay:${i * 0.2}s` }))),
      status: [lead, h("p", { className: "sub", textContent: `${ctx.what}, ${NAME[ctx.who]} to move` }), hint],
      timer: secs, // outside the status region, so the seconds aren't announced
      after: [guessing?.box, h("button", { tid: "aq-cancel", className: "link", textContent: "Cancel", onclick: cancel })],
    });
    timer = setInterval(() => {
      const s = Math.round((Date.now() - t0) / 1000);
      if (!document.hidden) secs.textContent = `${s} s`;
      if (s >= 60 && outBox.dataset.state === "thinking") wait("still_waiting", "Still waiting. Free servers queue requests.");
    }, 1000);

    const fail = (code, detail) => { stop(); guessing?.lock(); showError({ code, detail }, ctx); };
    // Queen has answered, and the card's short sentences are being written on this device, with Chrome's built-in
    // model or plain rules: by the worker (its "tidying" status), or by AQ.tidy() (content/format.js), which never
    // rejects, resolves within 6 s and returns a result that already has a card unchanged. The answer is then shown
    // once and its text is never swapped. Until then the ask is still in flight, so Cancel, another ask and leaving
    // the page all drop it, while closing the panel does not. The status changes only when this takes over a quarter
    // of a second, which the rules alone never do.
    let answered = false, slow = 0;
    const tidying = () => { slow ||= setTimeout(() => { if (id === reqId && port) { lead.textContent = "Queen has answered."; wait("tidying", "Shortening it on this device."); } }, 250); };
    const tidy = async (r) => {
      answered = true;
      tidying();
      let out = r;
      try { out = (await (AQ.tidy || (async (x) => x))(r)) || r; } catch {}
      if (id !== reqId) return; // cancelled or replaced meanwhile
      stop();
      guessing?.lock();
      showResult(out, ctx);
    };
    try {
      const p = port = chrome.runtime.connect({ name: "queen" });
      p.onMessage.addListener((m) => {
        if (id !== reqId || answered) return; // a late reply to an ask that was cancelled or replaced
        if (m.status === "still_waiting") wait("still_waiting", "Still waiting. Free servers queue requests.");
        else if (m.status === "backup") wait("backup", "The first server didn't answer. Trying the backup server.");
        else if (m.status === "tidying") tidying();
        if (m.status) return;
        if (m.result && m.result.positionCheck !== "mismatch") return tidy(m.result);
        stop();
        guessing?.lock();
        m.result ? showResult(m.result, ctx) : showError(m.error, ctx);
      });
      p.onDisconnect.addListener(() => {
        void chrome.runtime?.lastError;
        if (id === reqId && port === p && !answered) fail(dead() ? "extension_reloaded" : "cancelled", "The connection to the extension closed.");
      });
      p.postMessage({ type: "ask", ...msg, fresh, ...(prefer && { prefer }) });
      if (prefs?.workerFormats !== true) AQ.warm?.(); // this window writes the card: load its model meanwhile
    } catch (e) {
      fail("extension_reloaded", String(e?.message || e));
    }
  }
  // Ask the same question again, or another one about the same position (Queen's reply to the move just explained):
  // put back the side and source it was asked with, then go through ask().
  function again(ctx, opts, mode = ctx.mode) {
    if (key(pos) === ctx.key) { side = ctx.side; useBoard = ctx.useBoard; }
    if (shown?.error) cancel(); // if the board has moved, ask() explains why nothing was sent
    ask(mode, { ...opts, from: ctx.key });
  }

  // --- result ---
  // The board moved after the ask: flag the answer, offer one re-ask for the position now on the board, and
  // switch off the actions that would repeat the old one. A board still in motion counts as moved at once; its
  // re-ask appears when the pieces settle (the next read, at most 250 ms later).
  function refreshStale() {
    const stale = !!shown?.banner && (reading || key(pos) !== shown.ctx.key);
    if (shown?.banner) {
      // Whichever ask the new position allows. A reply follows an Explain, so it starts over from one.
      const q = stale && !reading && (build(shown.ctx.mode === "reply" ? "explain" : shown.ctx.mode) || build("best") || build("explain"));
      shown.banner.hidden = !stale;
      shown.reask.hidden = !q;
      if (q) Object.assign(shown.reask, { textContent: q.label, onclick: () => ask(q.msg.mode) });
      for (const b of shown.lock) b.disabled = stale;
    }
    const text = gateText || note || (stale ? STALE : "");
    if (live.textContent !== text) live.textContent = text;
  }

  // --- the answer card (docs/output-format.md) ---
  // Who writes what: the move, the estimate, the main line, which other moves are listed and their tags are Queen's
  // checked data. The short sentences (why, key idea, one reason per move) come from AQ.tidy(), written by Chrome's
  // on-device model or by plain rules, and are shown as plain text through text(), never as Markdown.
  const OWN = "The move, the estimate and the line are Queen's own. ";
  const BY = {
    nano: "Chrome's built-in AI shortened the rest on this device.",
    mixed: "Chrome's built-in AI shortened part of the rest on this device, and the other points are Queen's own sentences.",
    rules: "The rest is picked from Queen's sentences.",
  };
  const TAGS = { "Also good": "good", "Slightly worse": "", Worse: "", "Much worse": "bad", Weakest: "bad" };
  const str = (v) => (typeof v === "string" ? v.trim() : "");
  // A card that doesn't fit the contract is not shown. The moves listed are r.promising (Queen's own list), each
  // checked again here as legal in the analysed position; card.others only adds a tag and a reason to them.
  // card.played is Queen's note on the move that was played (Explain, when Queen prefers another move): it is shown
  // only for that very move and only when it says something, and the move then leaves the list.
  function cardOf(r, best, played) {
    const c = r.card, why = Array.isArray(c?.why) ? c.why.map(str).filter(Boolean).slice(0, 3) : [];
    if (!best || !why.length || !Object.hasOwn(BY, c.source)) return null;
    const said = (o, san) => ({ san, tag: Object.hasOwn(TAGS, o?.tag) ? o.tag : null, reason: str(o?.reason) });
    const note = played && !C.sameMove(best, played) && C.sameMove(c.played?.san, played) ? said(c.played, played) : null;
    const rated = note?.tag || note?.reason ? note : null;
    const others = (Array.isArray(r.promising) ? r.promising : [])
      .filter((san, i, all) => C.isStrictSan(san) && !C.sameMove(san, best) && !(rated && C.sameMove(san, played)) &&
        all.findIndex((x) => C.sameMove(x, san)) === i && C.replay(r.fen, [san]))
      .slice(0, 3).map((san) => said((Array.isArray(c.others) ? c.others : []).find((x) => C.sameMove(x?.san, san)), san));
    return { source: c.source, why, idea: str(c.idea), played: rated, others };
  }
  // Queen's estimate, as the worker read it by rule from Queen's evaluation sentence: who is ahead, the words, and
  // the signed number ("+1.51", or "−0.21" when Black is ahead). It is shown only in the contract's exact wording,
  // with a sign that matches the side and digits that are in the sentence. Anything else gets no estimate row, and
  // the sentence is still in Queen's full answer.
  const AHEAD = /^(White|Black) is (?:(?:slightly|clearly|much|significantly|decisively) )?better$/;
  function estimateOf(r) {
    const e = r.estimate, sentence = str(r.evaluationText);
    if (!e || !sentence || typeof e.words !== "string") return null;
    if (e.ahead == null) return e.words === "About equal" ? { words: e.words } : null;
    if (!["w", "b"].includes(e.ahead) || AHEAD.exec(e.words)?.[1] !== NAME[e.ahead]) return null;
    if (e.number == null) return { words: e.words };
    const white = e.ahead === "w", m = typeof e.number === "string" && /^([+−-]?)(\d{1,2}(?:\.\d{1,2})?)$/.exec(e.number);
    if (!m || (m[1] && (m[1] === "+") !== white) || !sentence.includes(m[2])) return null;
    // The chip is hidden from screen readers, which get "plus 1.51, White is better".
    return { words: e.words, side: e.ahead, chip: (white ? "+" : "−") + m[2], spoken: `${white ? "plus" : "minus"} ${m[2]}, ` };
  }
  // "4.Nxe5 Qf6 5.O-O Ne6": one unbreakable unit per move number. A line without numbers is one unit per move.
  // Queen's move is marked when the line starts with it. The text is the line, character for character.
  // Each move that can be played on the board from `fen`, in order, is a button (`plies`) whose position is in
  // `steps`: the mini board shows it while the button is pointed at or has focus. The rest of the line is plain text.
  function lineOf(line, best, fen) {
    const numbered = /\d\./.test(line), units = [], sans = [], plies = [];
    const parts = (t) => /^(\d+\.(?:\.\.)?)?(.*)$/.exec(t).slice(1); // [move number, move]
    for (const t of line.trim().split(/\s+/))
      !numbered || !units.length || units.at(-1).length > 1 || /^\d+\.(?!\.\.)/.test(t) ? units.push([t]) : units.at(-1).push(t);
    for (const san of units.flat().map((t) => parts(t)[1]).filter(Boolean)) { if (!C.isStrictSan(san)) break; sans.push(san); }
    const steps = fen ? C.line(fen, sans) : [];
    let n = 0, playable = true; // moves so far, and whether every one of them is a step
    const move = (t, first) => {
      const [num, san] = parts(t), mine = first && best && C.sameMove(san, best) ? h("b", {}, san) : san;
      if (!san || !(playable &&= n < steps.length && sans[n] === san)) return [num, mine];
      plies.push(h("button", { className: "ply", "data-ply": String(n++) }, mine));
      return [num, plies.at(-1)];
    };
    const el = h("p", { tid: "aq-line", className: "moves" },
      units.flatMap((u, i) => [i ? " " : "", h("span", {}, move(u[0], !i), u[1] && " ", u[1] && move(u[1]))]));
    return { el, steps, plies };
  }

  // The mini board: an SVG drawn here, with no image files. Pieces are the filled chess glyphs in each side's colour.
  // `home` is the asked position, with an arrow for Queen's move; show(step) is a position from the main line with
  // the squares of the move just played marked, and show() goes back. Its label says what is on it.
  const SVG = (tag, attrs, ...kids) => {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.append(...kids);
    return el;
  };
  const MEN = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
  const DARK = [...Array(64)].map((_, i) => ((i + (i >> 3)) % 2 ? `M${(i & 7) * 22} ${(i >> 3) * 22}h22v22h-22z` : "")).join("");
  function miniBoard(view, home) { // view: the side at the bottom; home: { fen, arrow: [from, to] | null, label }
    const el = SVG("svg", { class: "board", viewBox: "0 0 176 176", role: "img", focusable: "false", "data-testid": "aq-board" });
    const at = (sq) => { // the square's top left corner
      const file = sq.charCodeAt(0) - 97, rank = +sq[1];
      return view === "b" ? [(7 - file) * 22, (rank - 1) * 22] : [file * 22, (8 - rank) * 22];
    };
    const show = ({ fen, arrow, last, label } = home) => {
      const kids = [SVG("rect", { class: "lt", width: 176, height: 176 }), SVG("path", { class: "dk", d: DARK })];
      for (const sq of last || []) kids.push(SVG("rect", { class: "hi", x: at(sq)[0], y: at(sq)[1], width: 22, height: 22 }));
      for (const [sq, piece] of Object.entries(C.parseFen(fen)?.placement || {}))
        kids.push(SVG("text", { class: piece === piece.toLowerCase() ? "pb" : "pw", x: at(sq)[0] + 11, y: at(sq)[1] + 11 }, MEN[piece.toLowerCase()] + "\uFE0E"));
      if (arrow) { // from the middle of one square to the middle of the other, clear of the piece that is about to move
        const [a, b] = arrow.map((sq) => at(sq).map((v) => v + 11)), len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
        const pt = (along, across = 0) => `${(a[0] + ux * along - uy * across).toFixed(1)} ${(a[1] + uy * along + ux * across).toFixed(1)}`;
        kids.push(SVG("path", { class: "arrow", d: `M${pt(8, 2.3)}L${pt(len - 7, 2.3)}L${pt(len - 7, 6.5)}L${pt(len + 4)}L${pt(len - 7, -6.5)}L${pt(len - 7, -2.3)}L${pt(8, -2.3)}Z` }));
      }
      el.replaceChildren(SVG("g", { "aria-hidden": "true" }, ...kids)); // the label says it all: the glyphs are not read out
      el.setAttribute("aria-label", label);
    };
    show();
    return { el, show };
  }
  // A move number in front of a move ("4.Nxe5", "4...Nxf3+"), never a decimal such as "1.51".
  const unnumbered = (s) => s.replace(/\b\d{1,3}\.(?:\.\.)?\s*(?=[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8]|O-O)/g, "");

  // One request for a review, under a good answer, once the background says it is time (getPrefs.askRating). The link
  // and the × both end it for good. Nothing is offered in return.
  function rating() {
    const seen = () => {
      savePrefs({ askRating: false, ratingSeen: true });
      const focus = box.contains(root.activeElement);
      box.hidden = true;
      if (focus) outBox.focus({ preventScroll: true });
    };
    const box = h("div", { tid: "aq-rate", className: "rate" },
      h("p", {}, "Finding this useful? A review helps other players find Ask Queen. ",
        h("a", { tid: "aq-rate-link", href: `https://chromewebstore.google.com/detail/${chrome.runtime.id}/reviews`, target: "_blank", rel: "noopener noreferrer",
          textContent: "Review it on the Chrome Web Store (opens in a new tab)", onclick: seen })),
      h("button", { tid: "aq-rate-dismiss", className: "icon", "aria-label": "Don't ask again", onclick: seen }, deco("", "×")));
    return box;
  }

  function showResult(r, ctx) { // a reply the panel can't render becomes a named error, never a broken panel
    try { renderResult(r, ctx); } catch (e) { showError({ code: "bad_response", detail: `The reply could not be shown: ${e?.message || e}` }, ctx); }
  }
  function renderResult(r, ctx) {
    if (r.positionCheck === "mismatch") return showError({ code: "mismatch", detail: `Asked about ${ctx.fen} ${ctx.played || ""}. The answer was for ${r.fen}.` }, ctx);
    const reply = ctx.mode === "reply", best = r.best?.san, played = reply ? null : ctx.played; // a reply is Queen's own move, with no move to compare
    const agree = !!best && !!played && C.sameMove(best, played);
    const title = !best ? "Queen didn't name a clear move" // only a verified move may be the headline or the verdict
      : !played ? `Queen plays ${ctx.lab(best)}`
      : agree ? `Queen agrees with ${ctx.lab(played)}` : `${ctx.lab(played)} was played. Queen prefers ${ctx.lab(best)}.`;
    const other = r.truncated && h("button", { tid: "aq-other-server", className: "link", textContent: "Try the other server", onclick: () => again(ctx, { fresh: true, prefer: "other" }) });
    // On a scanned board the real move numbers are unknown, so the main line counts from the asked position
    // ("1...e5 2.Nf3") and says so. It arrives that way when the reply echoes the placeholder clocks that were sent;
    // a line numbered any other way has numbers nobody can vouch for, and they are dropped, from the line and from
    // the card's sentences alike.
    const counted = !!ctx.bare && /^1\.(?:\.\.)?[^\d\s]/.test(r.criticalLine);
    const line = str(ctx.bare && !counted ? str(r.criticalLine).replace(/\d+\.(?:\.\.)?\s*/g, "") : r.criticalLine);
    const plain = (s) => words(ctx.bare && !counted ? unnumbered(s) : s);
    const card = cardOf(r, best, played), est = best ? estimateOf(r) : null, sentence = str(r.evaluationText);
    const glossary = prefs?.glossary !== false;
    seen = glossary ? new Set() : null; // Queen's full answer explains each term once; so does the card, below
    const rated = card?.played; // Explain, and Queen prefers another move: Queen's note on the played move comes first
    // With Queen's note on the played move there is nothing to add: the note is the first thing in the card.
    const verdict = best && played && (agree ? !card && "This is its explanation."
      : !rated && `This explains ${C.stripSan(best)}. Queen can't judge ${C.stripSan(played)} directly.`);
    const section = (tid, title, ...kids) => h("section", { tid }, h("h4", { textContent: title }), ...kids);
    const tag = (o) => o.tag && h("span", { className: `tag ${TAGS[o.tag]}`.trim(), textContent: o.tag });
    const reason = (o) => o.reason && h("p", {}, plain(o.reason));
    const analysis = h("div", { tid: "aq-analysis", className: "md" }, md(r.analysis || "Queen didn't write an explanation this time."));
    const evaluation = sentence && h("div", { className: "md" }, h("h4", { textContent: "Evaluation" }), h("p", { tid: "aq-eval" }, words(sentence)));
    seen = glossary ? new Set() : null;
    // The mini board: the position Queen analysed, seen from the side to move, or from the side that made the move
    // being replied to. Queen's move is an arrow; a move in the main line shows the position after it.
    const view = reply ? flip(ctx.who) : ctx.who, onBoard = !!C.parseFen(r.fen);
    const moves = line ? lineOf(line, best, onBoard && r.fen) : null, first = onBoard && best && C.line(r.fen, [best])[0];
    const from = `Board from ${NAME[view]}'s side`;
    const board = onBoard && miniBoard(view, { fen: r.fen, arrow: first && [first.from, first.to],
      label: `${from}: ${ctx.what}.${first ? ` An arrow marks Queen's move ${ctx.lab(best)}, from ${first.from} to ${first.to}.` : ""}` });
    const at = { hover: null, focus: null };
    const peek = (how, i) => {
      at[how] = i;
      const now = at.hover ?? at.focus, step = moves.steps[now];
      moves.plies.forEach((b, k) => b.classList.toggle("on", k === now));
      board.show(step && { fen: step.fen, last: [step.from, step.to],
        label: `${from}, after ${ctx.bare ? step.san : C.moveLabel(step.san, r.fen, now)}, from ${step.from} to ${step.to}.` });
    };
    if (board) moves?.plies.forEach((b, i) => Object.assign(b, { onmouseenter: () => peek("hover", i), onmouseleave: () => peek("hover", null),
      onfocus: () => peek("focus", i), onblur: () => peek("focus", null) }));
    const boardNote = board && [first && "The arrow is Queen's move.", moves?.plies.length ? "Point at or tab to a move in the line to see it on the board."
      : !first && "This is the position Queen was asked about."].filter(Boolean).join(" ");
    const copy = h("button", { tid: "aq-copy-fen", className: "btn", textContent: "Copy FEN", onclick: async () => {
      try { await navigator.clipboard.writeText(r.fen); copy.textContent = "Copied"; } catch { copy.textContent = "Couldn't copy"; }
      setTimeout(() => { copy.textContent = "Copy FEN"; }, 1500);
    } });
    const redo = h("button", { tid: "aq-ask-again", className: "btn", textContent: "Ask again", onclick: () => again(ctx, { fresh: true }) });
    // Queen prefers another move and can't grade the one played, but it can answer it: its own move in the position
    // after the played move. One more ask of the same kind, through ask().
    const answer = best && played && !agree && ctx.fromMoves && !played.includes("#") &&
      h("button", { tid: "aq-reply", className: "btn", textContent: `See Queen's reply to ${ctx.lab(played)}`, onclick: () => again(ctx, {}, "reply") });
    const guessed = ctx.guess && h("p", { tid: "aq-guess-result" }, `You guessed ${C.stripSan(ctx.guess)}.`,
      best && (C.sameMove(ctx.guess, best) ? " Queen plays it too." : ` Queen plays ${C.stripSan(best)}.`));
    // A plain link, so nothing is sent unless it is clicked: lichess then gets the analysed position in the address.
    // The FEN is the server's, so it becomes part of an address only when it is strictly a FEN.
    const engine = C.parseFen(r.fen) && h("a", { tid: "aq-lichess", className: "link", href: LICHESS + r.fen.replace(/ /g, "_"),
      target: "_blank", rel: "noopener noreferrer", textContent: "Check with an engine on lichess (opens in a new tab)" });
    const reask = h("button", { tid: "aq-stale-reask", className: "btn" });
    const banner = h("div", { tid: "aq-stale", className: "caveat", hidden: true }, h("p", { textContent: STALE }), row(reask));

    show("result", {
      before: reply ? h("div", { tid: "aq-context" }, h("p", { tid: "aq-reply-title", className: "kicker", textContent: `Queen's reply to ${ctx.replyTo}` }),
          h("p", { className: "sub" }, disc(ctx.who), `What ${NAME[ctx.who]} plays against it`))
        : h("p", { tid: "aq-context", className: "sub" }, disc(ctx.who), `${ctx.what}, ${NAME[ctx.who]} to move`),
      status: h("h3", { tid: "aq-headline", textContent: title }),
      after: [other && h("div", { tid: "aq-truncated", className: "caveat" }, h("p", { textContent: "The answer was cut off." }), other),
        banner,
        guessed,
        verdict && h("p", { tid: "aq-verdict", className: "sub", textContent: verdict }),
        r.best?.source === "prose_verified" && h("p", { tid: "aq-from-text", className: "sub", textContent: "This move was taken from Queen's text." }),
        !best && r.suggestion?.san && h("p", { tid: "aq-suggestion", className: "caveat", textContent: `Queen's text suggests ${ctx.lab(r.suggestion.san)} (unverified)` }),
        answer && !rated && row(answer),
        h("div", { tid: "aq-card", className: "card" },
          rated && h("section", { tid: "aq-played", className: "played" }, h("div", {}, h("h4", { textContent: `Queen on ${ctx.lab(played)}` }), tag(rated)), reason(rated),
            answer && row(answer)), // with Queen's note on the played move, the way to see its reply sits in the same box
          est && h("div", { tid: "aq-estimate", className: "est" },
            est.chip && deco(`chip ${est.side}`, est.chip),
            h("div", {}, h("p", {}, est.chip && h("span", { className: "sr", textContent: est.spoken }), est.words),
              h("p", { className: "sub", textContent: `Queen's estimate after ${ctx.lab(best)}` }))),
          card && section("aq-why", `Why ${ctx.lab(best)}`, h("ul", { className: "why" }, card.why.map((w) => h("li", {}, plain(w))))),
          // The board sits beside the line it plays through, after the reasons: the page's own board already shows the position.
          (board || moves) && h("div", { tid: "aq-position", className: "pos" }, board?.el,
            moves ? section("aq-main-line", "Main line", moves.el,
              counted && h("span", { tid: "aq-line-note", className: "sub", textContent: "Numbered from this position" }),
              boardNote && h("p", { tid: "aq-board-note", className: "hint", textContent: boardNote }))
            : h("p", { tid: "aq-board-note", className: "hint", textContent: boardNote })),
          card?.idea && section("aq-idea", "Key idea", h("p", {}, plain(card.idea))),
          card?.others.length > 0 && section("aq-others", "Other moves", h("ul", { className: "cands" }, card.others.map((o) => h("li", { className: "cand" },
            h("div", {}, h("span", { className: "mv", textContent: ctx.lab(o.san) }), " ", tag(o)), reason(o))))),
          !card && h("p", { tid: "aq-no-card", className: "sub", textContent: !best && r.suggestion?.san
            ? "There are no short points, because Queen's move couldn't be checked." : "There are no short points for this answer." }),
          // Queen's text as it was shown before there was a card, then its evaluation sentence. Open when there is no
          // card to read first.
          h("details", { tid: "aq-full", className: "full", open: !card }, h("summary", { textContent: "Queen's full answer" }), analysis, evaluation),
          card && h("p", { tid: "aq-by", className: "note", textContent: OWN + BY[card.source] })),
        row(copy, redo),
        engine,
        h("p", { tid: "aq-result-footer", className: "raw", textContent: `Answered by ${SERVER[r.server] || "Queen's server"} in ${Math.round(r.seconds) || 0} s${r.cached ? " · saved answer" : ""}` }),
        prefs?.askRating === true && best && !r.truncated && rating()],
    });
    shown = { ctx, banner, reask, lock: [redo, other, answer].filter(Boolean) };
    body.scrollTop = 0;
    refreshStale();
  }

  function showError(error, ctx) {
    const code = error?.code || "unknown";
    const extra = (k) => error?.[k] ?? error?.detail?.[k]; // reason and retryAfter sit on the error, or inside an object detail
    const detail = typeof error?.detail === "string" ? error.detail : error?.detail?.message || "";
    const [title, sentence, label, action] = errorCopy(code, ctx?.fromMoves, extra("reason"));
    const retry = () => again(ctx, { guess: ctx.guess }); // the user's own click: a new ask, with its guess kept
    // Asleep: the server is starting, so the panel waits 30 s and asks again by itself, twice at most for one ask.
    // "Try now" is that same retry, early. Cancel, or a third failure, leaves the plain Try again.
    const auto = code === "asleep" && !!ctx && ctx.auto < 2, sooner = () => again(ctx, { guess: ctx.guess, auto: ctx.auto + 1 });
    const act = auto ? sooner : {
      retry,
      fresh: () => again(ctx, { fresh: true }),
      other: () => again(ctx, { fresh: true, prefer: "other" }),
      token: () => { openSettings("token"); Object.assign(go, { textContent: "Try again", onclick: retry }); }, // back from Settings: retry without a reload
      pieces: () => { useBoard = true; cancel(); render(); (askBox.querySelector("button:not(:disabled)") || panel).focus(); },
      dismiss: () => { cancel(); panel.focus(); },
      reload: () => location.reload(),
    }[action];
    const go = h("button", { tid: "aq-error-action", className: "btn primary", textContent: auto ? "Try now" : label, onclick: act });
    const line = auto && h("p", { tid: "aq-retry", className: "retry", "aria-hidden": "true" }); // the seconds are for the eye; the alert says it once
    const halt = auto && h("button", { tid: "aq-retry-cancel", className: "btn", textContent: "Cancel", onclick: () => {
      cool = null;
      clearTimeout(retryTimer);
      line.remove();
      halt.remove();
      Object.assign(go, { textContent: label, onclick: retry });
      go.focus();
    } });
    show("error", {
      before: ctx && h("p", { tid: "aq-context", className: "sub" }, disc(ctx.who), `${ctx.what}, ${NAME[ctx.who]} to move`),
      alert: [h("h3", { ...(code === "mismatch" && { tid: "aq-headline" }), textContent: title }), h("p", { textContent: sentence }), // a mismatch replaces the result headline
        auto && h("p", { className: "sr", textContent: "Ask Queen will try again in 30 seconds." })],
      after: [line, row(go, halt),
        code === "all_unavailable" && h("button", { tid: "aq-error-custom", className: "link", textContent: "Set up a custom server", onclick: () => openSettings() }),
        h("details", { tid: "aq-error-details" }, h("summary", { textContent: "Details" }),
          h("p", { className: "raw", textContent: `${code}${detail ? `: ${String(detail).slice(0, 500)}` : ""}` }))],
    });
    outBox.dataset.code = code;
    const pause = Math.max(0, Math.ceil(Number(extra("retryAfter")) || 0)) * 1000; // the background sets and caps the pause
    if (auto) cool = { until: Date.now() + Math.max(30000, pause), line, fire: sooner };
    else if (action === "retry" && pause) cool = { until: Date.now() + pause, go, label };
    countdown();
    shown = ctx ? { ctx, error: true } : null;
    refreshStale();
  }

  // The server asked for a pause (Retry-After): the retry button counts down to the expiry kept in `cool` and stays
  // off until then. A sleeping server gets a line that counts down to an automatic retry instead. Either is written,
  // and the one-second timer runs, only while the error can be seen. Closing the panel or hiding the tab stops both,
  // so nothing is sent unseen; opening or showing it again works out the time left afresh.
  function countdown() {
    clearTimeout(retryTimer);
    if (!cool || panel.hidden || document.hidden) return;
    const ms = cool.until - Date.now(), left = Math.ceil(ms / 1000), { fire } = cool;
    if (fire) cool.line.textContent = `Trying again in ${Math.max(left, 0)} s`;
    else {
      cool.go.disabled = left > 0;
      cool.go.textContent = left > 0 ? `Try again in ${left} s` : cool.label;
    }
    if (left > 0) retryTimer = setTimeout(countdown, ms - (left - 1) * 1000); // when the number next changes
    else { cool = null; if (fire) retryTimer = setTimeout(fire); } // after this render, and through ask()
  }
  document.addEventListener("visibilitychange", countdown);
})();
