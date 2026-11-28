const assert = require("node:assert/strict");
const { fixtureDoc, read } = require("./unit");
const { selectors, rootFor, nodeFor } = require("./ui");
const F = require("./fixtures");
const bg = require("../background.js");
require("../content/glossary.js");
const G = globalThis.AQGlossary;
const source = () => read("content/panel.js");
const settle = () => new Promise(setImmediate);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bodyOf = (id) => F.SITES[id].html.match(/<body>([\s\S]*)<\/body>/)[1];

// TEMPORARY, until the 1.1 logic lands in content/chess.js: minimal stand-ins for AQChess.line, legalMoves and
// matchGuess, built on the shipped AQChess.replay. They are installed only where the real functions are missing
// (here, and in the browser suite through its isolated world), so the merged build is tested against the real ones.
function logicStubs() {
  const C = globalThis.AQChess;
  if (!C || C.line) return false;
  const mine = (piece, side) => !!piece && (piece === piece.toUpperCase()) === (side === "w");
  C.line = (fen, sans) => {
    const out = [];
    for (const san of sans) {
      const before = C.parseFen(fen), next = C.replay(fen, [san]);
      if (!before || !next) break;
      const was = before.placement, now = C.parseFen(next).placement;
      const king = (squares, map) => squares.find((sq) => map[sq].toUpperCase() === "K") || squares[0]; // castling: the king
      out.push({ san, fen: next, from: king(Object.keys(was).filter((sq) => mine(was[sq], before.side) && !now[sq]), was),
        to: king(Object.keys(now).filter((sq) => mine(now[sq], before.side) && now[sq] !== was[sq]), now) });
      fen = next;
    }
    return out;
  };
  const cache = new Map();
  C.legalMoves = (fen) => {
    if (cache.has(fen)) return cache.get(fen);
    const squares = [..."abcdefgh"].flatMap((f) => [..."12345678"].map((r) => f + r)), found = new Map(); // position after -> shortest SAN
    const tries = ["O-O", "O-O-O"];
    for (const to of squares) {
      for (const piece of "KQRBN") for (const from of ["", ..."abcdefgh", ..."12345678"]) tries.push(piece + from + to, piece + from + "x" + to);
      for (const promo of /[18]$/.test(to) ? ["=Q", "=R", "=B", "=N"] : [""]) {
        tries.push(to + promo);
        for (const file of "abcdefgh") tries.push(file + "x" + to + promo);
      }
    }
    if (C.parseFen(fen)) for (const san of tries) {
      const next = C.replay(fen, [san]);
      if (next && !(found.get(next)?.length <= san.length)) found.set(next, san);
    }
    cache.set(fen, [...found.values()]);
    return cache.get(fen);
  };
  C.matchGuess = (fen, text) => {
    const bare = (s) => s.trim().replace(/^[0o]-[0o](-[0o])?/i, (c) => c.toUpperCase().replaceAll("0", "O")).replace(/[x+#=!?]/g, "");
    const legal = C.legalMoves(fen), exact = legal.filter((san) => bare(san) === bare(text));
    const hits = exact.length ? exact : legal.filter((san) => bare(san).toLowerCase() === bare(text).toLowerCase());
    return hits.length === 1 ? hits[0] : null;
  };
  return true;
}

async function panelFixture(id, { firstUseSeen = true, mutate = (source) => source, prefsDelay = 0, workerFormats, askRating, guessFirst, glossary } = {}) {
  const s = fixtureDoc(id);
  const { w } = s;
  const calls = [], events = {}, sets = [], messages = [];
  // guessFirst and glossary: as the background's getPrefs reports them, on unless Settings switched them off.
  const prefs = { firstUseSeen, dock: "right", guessFirst: guessFirst !== false, glossary: glossary !== false, ...(workerFormats !== undefined && { workerFormats }) };
  // A stand-in for the background's getPrefs: askRating stays true until setPrefs has said ratingSeen.
  const answer = () => ({ ...prefs, ...(askRating !== undefined && { askRating: askRating && prefs.ratingSeen !== true }) });
  let disconnected = 0;
  Object.defineProperty(w.document, "hidden", { value: false, configurable: true });
  w.chrome = { runtime: {
    id: "test-extension",
    onMessage: { addListener: (cb) => { events.runtime = cb; } }, // the background's messages to this tab: openPanel, tokenSaved
    sendMessage: async (m) => {
      messages.push(JSON.parse(JSON.stringify(m)));
      if (m.type === "getPrefs") return prefsDelay ? new Promise((resolve) => setTimeout(() => resolve(answer()), prefsDelay)) : answer();
      if (m.type === "setPrefs") { sets.push(JSON.parse(JSON.stringify(m.prefs))); Object.assign(prefs, m.prefs); }
      if (m.type === "guard") return bg.guardFields(m.result, null); // the worker's token guard for AQ.tidy
    },
    connect: ({ name }) => {
      assert.equal(name, "queen");
      return { onMessage: { addListener: (cb) => { events.message = cb; } },
        onDisconnect: { addListener: (cb) => { events.disconnect = cb; } },
        postMessage: (m) => calls.push(JSON.parse(JSON.stringify(m))),
        disconnect() { disconnected++; },
      };
    },
  } };
  w.eval(read("content/glossary.js"));
  w.eval("(" + logicStubs + ")()");
  w.eval(mutate(source()));
  await settle();
  const element = (name) => nodeFor(w.document, name);
  const click = (name) => {
    const el = element(name);
    assert(el && !el.hidden && !el.disabled, name + " is actionable");
    el.click();
  };
  return { ...s, calls, prefs, sets, messages, element, click, events, root: rootFor(w.document),
    // The answer is shown after AQ.tidy() resolves, so a reply waits for the panel to leave its waiting states.
    async reply(m) {
      events.message(m);
      for (let i = 0; i < 800 && /^(?:thinking|still_waiting|backup|tidying)$/.test(element("out").dataset.state); i++) await sleep(i < 5 ? 0 : 10);
    },
    // A stand-in for content/format.js: AQ.tidy() resolves with the reply plus `extra`, after `ms`.
    tidy(extra, ms = 0) { w.AQ.tidy = (r) => new Promise((resolve) => setTimeout(() => resolve({ ...r, ...extra }), ms)); },
    async close() { if (!element("panel")?.hidden) element("close")?.click(); await settle(); s.close(); },
    async open() { click("launcher"); await settle(); }, get disconnected() { return disconnected; } };
}

const result = { server: "boneyland", seconds: 1, cached: false, fen: F.ITALIAN, analysis: "Develop the bishop.",
  best: { san: "Be7", uci: "f8e7", source: "structured" }, positionCheck: "ok" };
const renderedTags = new Set(["P", "UL", "OL", "LI", "H4", "STRONG", "EM", "CODE"]);
// A glossary mark: a span with exactly four fixed attributes around text. Its description is a definition from the
// glossary's own table, or the plain words the glossary makes from the move it wraps. Nothing else in it is Queen's.
const isTerm = (el) => el.tagName === "SPAN" && el.children.length === 0 &&
  [...el.attributes].map((a) => a.name).sort().join() === "aria-description,class,role,tabindex" &&
  el.className === "term" && el.getAttribute("role") === "term" && el.getAttribute("tabindex") === "0" &&
  (G.TERMS.some(([, definition]) => definition === el.getAttribute("aria-description")) || el.getAttribute("aria-description") === G.san(el.textContent));
function assertSafeAnalysis(analysis) {
  assert(analysis);
  for (const el of analysis.querySelectorAll("*")) {
    if (isTerm(el)) continue;
    assert(renderedTags.has(el.tagName), el.tagName + " is outside the Markdown subset");
    for (const attr of el.attributes) assert(el.tagName === "LI" && attr.name === "value" && /^\d+$/.test(attr.value));
  }
  assert.match(analysis.textContent, /&lt;img/);
  assert.match(analysis.textContent, /\[click\]\(javascript:/);
  assert.doesNotMatch(analysis.textContent, /<(?:PIECE|SQUARE)_/);
}

// Fake cards shaped like the contract in docs/output-format.md (section 8), as the result carries them. BEST is the
// mockup's hand-written formatter text for the recorded answer (4.Nxe5) and RULES is what the rules give for it;
// EXPLAIN goes with a reply about the position before 3.Bc4.
const BEST = {
  promising: ["O-O", "c3"], estimate: { ahead: "w", words: "White is better", number: "+1.51" },
  card: { source: "nano", played: null,
    why: ["Captures the central pawn, giving White a material edge.", "Puts a dominant knight on e5 that attacks f7 and c6.",
      "White retains the extra pawn and a modest space advantage."],
    idea: "Castle, then play d4 for a central pawn duo on d4 and e4 that restricts Black's pieces.",
    others: [{ san: "O-O", tag: "Slightly worse", reason: "4...Nxf3+ eliminates White's active knight, so White's edge is slightly smaller." },
      { san: "c3", tag: "Weakest", reason: "After 4...Nxf3+ White retains only a modest space advantage and the bishop pair." }] },
};
const RULES = { ...BEST, card: { source: "rules", played: null,
  why: ["Capturing the central pawn and establishing a dominant white knight on e5.", "This gives White a material edge and a powerful centralized piece that attacks f7 and c6."],
  idea: "White retains the extra pawn and a modest space advantage, with the white knight on e5 continuing to exert pressure.",
  others: [{ san: "O-O", tag: "Slightly worse", reason: "Black can play 4...Nxf3+, eliminating White's active knight." },
    { san: "c3", tag: "Weakest", reason: "White retains only a modest space advantage and the bishop pair, as Black has a sound structure and can complete development comfortably." }] } };
const EXPLAIN = {
  promising: ["Bc4", "d4"], estimate: { ahead: "w", words: "White is slightly better", number: "+0.3" },
  card: { source: "rules", why: ["Pins the knight that defends e5."], idea: "",
    played: { san: "Bc4", tag: "Also good", reason: "Develops the bishop toward f7." }, // Queen's note on the played move
    others: [{ san: "d4", tag: null, reason: "Opens the center at once." }] },
};

function runPanelTests(test) {
  for (const [name, { expect: e }] of Object.entries(F.SITES)) {
    test("Panel fixture " + name, async () => {
      const s = await panelFixture(name);
      try {
        assert.equal(s.w.document.documentElement.dataset.fixture, name);
        if (e.gate || e.noBoard) { assert(s.element("launcher").hidden); assert.equal(s.calls.length, 0); return; }
        await s.open();
        if (e.unreadable) {
          assert.match(s.element("ask").textContent, /can't read this board/i);
          assert.equal(s.element("best"), null);
        } else if (e.mate) {
          assert.match(s.element("game-over").textContent, /game is over here/i);
          assert.equal(s.element("best"), null);
          assert(s.element("explain"));
        } else {
          if (e.disagree) assert.match(s.element("disagree").textContent, /disagree/i);
          if (e.choose) {
            assert(s.element("best").disabled);
            s.click("side-" + e.choose.toLowerCase());
          }
          const type = e.explain ? "explain" : "best";
          assert.match(s.element(type).textContent, e.explain ? /^Would Queen play .+\?$/ : /^Queen's move for (White|Black)$/);
          if (e.explain) assert.equal(s.element("explain").textContent, `Would Queen play ${e.explain}?`);
          s.click(type);
          assert.equal(s.calls.length, 1);
          assert.equal(s.calls[0].fen, e.fen);
          assert.equal(s.calls[0].moves, e.moves);
          assert(bg.validAsk(s.calls[0]));
          const answer = bg.normalized([{ fen: e.replyFen, analysis: "Develop.", best_move_san: null }],
            "boneyland", s.calls[0], "boneyland", 1);
          assert.equal(answer.positionCheck, "ok");
          await s.reply({ result: answer });
          assert(s.element("headline"));
        }
        if (e.mate || e.unreadable) assert.equal(s.calls.length, 0);
      } finally { await s.close(); }
    });
  }
  test("First-use notice and docking write only the panel prefs", async () => {
    const s = await panelFixture("lichess-analysis", { firstUseSeen: false });
    try {
      await s.open();
      assert.match(s.element("notice").textContent, /community servers/i);
      s.click("notice-ok");
      assert(s.prefs.firstUseSeen);
      s.click("dock");
      assert.equal(s.prefs.dock, "left");
      assert(s.element("panel").classList.contains("left"));
    } finally { await s.close(); }
  });
  test("Shipped panel renders each typed error with an alert, action and collapsed details", async () => {
    for (const code of [...Object.keys(bg.CODES), "mismatch"]) {
      const s = await panelFixture("lichess-analysis");
      try {
        await s.open();
        s.click("best");
        if (code === "mismatch") await s.reply({ result: { ...result, positionCheck: "mismatch" } });
        else await s.reply({ error: { code, detail: "<b>detail</b>" } });
        assert.equal(s.element("out").dataset.code, code);
        assert.equal(s.element("error").getAttribute("role"), "alert");
        assert(s.element("error-action"));
        assert.equal(s.element("error-details").open, false);
        assert.equal(s.element("error-details").querySelector("b"), null);
      } finally { await s.close(); }
    }
  });
  test("Shipped result renderer passes hostile strings through the escape-first Markdown subset", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("best");
      await s.reply({ result: { ...result, analysis: F.XSS.join("\n\n") + "\n\n14. Play \x60e4\x60" } });
      assertSafeAnalysis(s.element("analysis"));
    } finally { await s.close(); }
  });
  test("Mutation sanity: disabling escaping in the shipped renderer fails the hostile-result assertion", async () => {
    const s = await panelFixture("lichess-analysis", { mutate: (source) => source.replace("const text = (s) => document.createTextNode(s);",
      'const text = (s) => { const t = document.createElement("template"); t.innerHTML = s; return t.content; };') });
    try {
      await s.open();
      s.click("best");
      await s.reply({ result: { ...result, analysis: F.XSS.join("\n\n") } });
      assert.throws(() => assertSafeAnalysis(s.element("analysis")), assert.AssertionError);
    } finally { await s.close(); }
  });
  test("Panel renders 200,000 characters of inline marks: inline() loops and nodes are appended one by one (Fable round 5)", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("best");
      // Far past the background's 20,000-character cap. The recursive inline() overflowed the stack at 20,000
      // characters, and append(...nodes) at about 200,000.
      await s.reply({ result: { ...result, analysis: "\x60a\x60".repeat(66666) + " *the* **end**" } });
      assert.equal(s.element("out").dataset.state, "result");
      assert.equal(s.element("analysis").querySelectorAll("code").length, 66666);
      assert.equal(s.element("analysis").textContent, "a".repeat(66666) + " the end");
    } finally { await s.close(); }
  });
  test("A reply the panel can't render becomes the bad_response error and the panel keeps working (Fable round 5)", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("best");
      // The renderer's one text sink fails, as it did when a very long reply overflowed the stack.
      const createTextNode = s.w.document.createTextNode;
      s.w.document.createTextNode = () => { throw new s.w.RangeError("Maximum call stack size exceeded"); };
      await s.reply({ result });
      s.w.document.createTextNode = createTextNode;
      assert.equal(s.element("out").dataset.state, "error");
      assert.equal(s.element("out").dataset.code, "bad_response");
      assert.equal(s.element("headline"), null, "no half-built result");
      assert.match(s.element("error-details").textContent, /could not be shown: Maximum call stack/);
      assert.equal(s.element("error-action").textContent, "Try the other server");
      s.click("error-action");
      assert.deepEqual(s.calls.map((c) => [c.fresh, c.prefer]), [[false, undefined], [true, "other"]]);
      await s.reply({ result });
      assert.match(s.element("headline").textContent, /Queen plays 3\.\.\.Be7/);
    } finally { await s.close(); }
  });
  test("Panel rejects clicks after the cursor changes, then flags earlier results stale", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("best");
      await s.reply({ result });
      const replace = (id) => {
        const match = F.SITES[id].html.match(/<body>([\s\S]*)<\/body>/);
        s.w.document.body.innerHTML = match[1];
      };
      replace("lichess-start");
      s.click("best");
      assert.equal(s.calls.length, 1);
      assert.match(s.element("changed").textContent, /board (?:changed|has moved)/i);
      assert(!s.element("stale").hidden);
      s.click("stale-reask");
      assert.equal(s.calls.length, 2);
      assert.equal(s.calls[1].fen, F.START);
      assert.equal(s.calls[1].moves, "");
    } finally { await s.close(); }
  });
  test("A click on another line's move while an ask is in flight cancels it and asks about the new move", async () => {
    const s = await panelFixture("lichess-sibling-nf3");
    try {
      await s.open();
      assert.equal(s.element("explain").textContent, "Would Queen play 2.Nf3?");
      s.click("explain");
      s.w.document.body.innerHTML = F.SITES["lichess-sibling-bc4"].html.match(/<body>([\s\S]*)<\/body>/)[1];
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(s.element("explain").textContent, "Would Queen play 2.Bc4?");
      s.click("explain");
      assert.equal(s.disconnected, 1);
      assert.deepEqual(s.calls.map((c) => c.played), ["Nf3", "Bc4"]);
      assert.equal(s.calls[1].moves, "e4 e5");
    } finally { await s.close(); }
  });
  test("A shown result goes stale as soon as the board starts moving; its re-ask comes within 300 ms of the board settling (GPT round 5)", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      const show = (id) => { s.w.document.body.innerHTML = bodyOf(id); };
      const state = () => ({ reading: !!s.element("reading"), stale: !s.element("stale").hidden, reask: !s.element("stale-reask").hidden,
        again: !s.element("ask-again").disabled });
      await s.open();
      s.click("best");
      await s.reply({ result });
      assert.deepEqual(state(), { reading: false, stale: false, reask: false, again: true });
      show("lichess-animation"); // another position, with its piece still in flight
      await sleep(300);
      assert.deepEqual(state(), { reading: true, stale: true, reask: false, again: false });
      assert.match(s.element("live").textContent, /board has moved/i);
      assert(s.element("best").disabled && s.element("explain").disabled);
      show("lichess-start"); // the pieces land on a new position
      await sleep(300);
      assert.deepEqual(state(), { reading: false, stale: true, reask: true, again: false });
      assert.equal(s.element("stale-reask").textContent, "Queen's move for White");
      s.click("stale-reask");
      await s.reply({ result: { ...result, fen: F.START, best: { san: "e4", uci: "e2e4", source: "structured" } } });
      assert.deepEqual(state(), { reading: false, stale: false, reask: false, again: true });
      // A piece that moves and lands back on the asked position: stale while it moves, current again afterwards.
      show("lichess-animation");
      await sleep(300);
      assert.deepEqual(state(), { reading: true, stale: true, reask: false, again: false });
      show("lichess-start");
      await sleep(300);
      assert.deepEqual(state(), { reading: false, stale: false, reask: false, again: true });
      assert.equal(s.element("live").textContent, "");
      assert.deepEqual(s.calls.map((c) => [c.fen, c.moves]), [[F.START, F.OPENING.join(" ")], [F.START, ""]]);
    } finally { await s.close(); }
  });
  test("Live regions exist and are empty before any text is written into them", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      for (const id of ["status", "live"]) {
        assert.equal(s.element(id).getAttribute("role"), "status", id);
        assert.equal(s.element(id).textContent.trim(), "", id);
      }
      const region = s.element("status");
      s.click("best");
      assert.equal(s.element("status"), region, "the same node gets the thinking text");
      assert.match(region.textContent, /\S/);
      await s.reply({ result });
      assert.equal(s.element("status"), region, "and then the headline");
      assert(region.contains(s.element("headline")));
    } finally { await s.close(); }
  });
  test("A board-fallback answer has no move number in its headline, and its critical line is numbered from the asked position", async () => {
    const s = await panelFixture("lichess-board-side");
    try {
      const lineFor = async (best, criticalLine, fen = F.E4) => {
        s.click("best");
        await s.reply({ result: { ...result, fen, best: { san: best, source: "structured" }, criticalLine } });
        return [s.element("line").textContent, s.element("line-note")?.textContent ?? null];
      };
      await s.open();
      // Black to move: the line counts from this position and says so once.
      assert.deepEqual(await lineFor("e5", "1...e5 2.Nf3 Nc6"), ["1...e5 2.Nf3 Nc6", "Numbered from this position"]);
      // That is the line the background builds: it numbers a supplied line from the reply's FEN, which has the
      // placeholder clocks that were sent, whatever numbers the server wrote.
      const reply = { fen: F.E4, analysis: "Take the centre.", best_move_san: "e5", best_move_uci: "e7e5", move_source: "best_move", critical_line_san: "14...e5 15.Nf3 Nc6" };
      assert.equal(bg.normalized([reply], "boneyland", s.calls[0], "boneyland", 1).criticalLine, "1...e5 2.Nf3 Nc6");
      assert.match(s.element("headline").textContent, /\be5\b/);
      assert.doesNotMatch(s.element("headline").textContent, /\d+\.(?:\.\.)?e5/);
      assert.match(s.element("out").textContent, /Position on the board \(move numbers unknown\), Black to move/);
      assert.equal(s.root.querySelectorAll('[data-testid="aq-line-note"]').length, 1);
      // A reply whose FEN carries other clocks than the placeholders that were sent: those numbers are not shown.
      assert.deepEqual(await lineFor("e5", "14...e5 15.Nf3"), ["e5 Nf3", null]);
      // White to move.
      s.click("side-switch");
      assert.deepEqual(await lineFor("d4", "1.d4 d5 2.c4", F.E4.replace(" b ", " w ")), ["1.d4 d5 2.c4", "Numbered from this position"]);
      assert.equal(s.element("headline").textContent, "Queen plays d4");
    } finally { await s.close(); }
    // With the page's exact FEN the clocks are known: real move numbers, no note.
    const exact = await panelFixture("lichess-custom-start");
    try {
      await exact.open();
      exact.click("best");
      await exact.reply({ result: { ...result, fen: exact.calls[0].fen, best: { san: "Kd7", source: "structured" }, criticalLine: "42...Kd7 43.Rh7+" } });
      assert.equal(exact.element("headline").textContent, "Queen plays 42...Kd7");
      assert.equal(exact.element("line").textContent, "42...Kd7 43.Rh7+");
      assert.equal(exact.element("line-note"), null);
    } finally { await exact.close(); }
  });
  test("UI copy: one spelling of Queen, the token copy says where it is stored and sent, and the reloaded error says reload once (round 5)", async () => {
    const options = read("options.html");
    for (const [file, text] of Object.entries({ "options.html": options, "content/panel.js": source(), "store/promo-tile.html": read("store/promo-tile.html") }))
      assert.doesNotMatch(text, /QUEEN/, file + " calls the model Queen");
    assert.match(options, /stored only in this browser/);
    assert.match(options.replace(/\s+/g, " "), /sent only with your questions, and only to the Queen server being asked\. The built-in servers always get it; a custom server gets it only if you tick the box/);
    assert.doesNotMatch(options, /every question|stays in this browser/);
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("best");
      await s.reply({ error: { code: "extension_reloaded" } });
      assert.doesNotMatch(s.element("error").textContent, /reload/i);
      assert.equal(s.element("error-action").textContent, "Reload this page");
    } finally { await s.close(); }
  });
  test("Another tab's ask shows its own copy, not the busy-server copy", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("best");
      await s.reply({ error: { code: "busy", detail: "Another tab is already asking Queen.", reason: "other_tab" } });
      assert.match(s.element("error").textContent, /Another tab is already asking Queen/);
    } finally { await s.close(); }
  });
  test("A Retry-After countdown writes nothing while the panel is closed or the tab hidden, and is right when seen again (GPT round 5)", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      let now = Date.now(), writes = 0;
      s.w.Date.now = () => now; // the panel's clock, so the time left is exact
      const hide = (hidden) => {
        Object.defineProperty(s.w.document, "hidden", { value: hidden, configurable: true });
        s.w.document.dispatchEvent(new s.w.Event("visibilitychange"));
      };
      // Every write anywhere in the panel's shadow root during `ms` of real time, with the panel's clock moved on first.
      const quiet = async (ms, advance) => {
        const seen = new s.w.MutationObserver((records) => { writes += records.length; });
        seen.observe(s.root, { subtree: true, childList: true, characterData: true, attributes: true });
        now += advance;
        await sleep(ms);
        seen.disconnect();
        return writes;
      };
      await s.open();
      s.click("best");
      await s.reply({ error: { code: "busy", detail: "Queue full", retryAfter: 3 } });
      const go = s.element("error-action");
      assert.equal(go.textContent, "Try again in 3 s");
      assert(go.disabled);
      // Closed panel in a hidden tab: 1.4 s pass, and the old one-second interval would have rewritten the button.
      s.element("close").click();
      await settle();
      hide(true);
      assert.equal(await quiet(1300, 1400), 0, "writes while closed and hidden");
      assert.equal(go.textContent, "Try again in 3 s");
      hide(false);
      await s.open();
      assert.equal(s.element("error-action"), go, "the same error is still there");
      assert.equal(go.textContent, "Try again in 2 s", "1.6 s left when reopened");
      assert(go.disabled);
      // Open panel, hidden tab: nothing either, and the right number the moment the tab is shown.
      hide(true);
      assert.equal(await quiet(1300, 800), 0, "writes while open and hidden");
      hide(false);
      assert.equal(go.textContent, "Try again in 1 s", "0.8 s left");
      // Closed past the expiry: reopening shows the plain retry, switched on.
      s.element("close").click();
      await settle();
      assert.equal(await quiet(1300, 1000), 0, "writes while closed");
      await s.open();
      assert.equal(go.textContent, "Try again");
      assert(!go.disabled);
      s.click("error-action");
      assert.equal(s.calls.length, 2);
    } finally { await s.close(); }
  });
  test("Open panel disconnects in-flight asks on puzzle, variant and in-progress route changes", async () => {
    for (const id of ["lichess-puzzle", "lichess-variant", "lichess-in-progress"]) {
      const s = await panelFixture("lichess-analysis");
      try {
        await s.open();
        s.click("best");
        s.w.history.pushState({}, "", F.SITES[id].url);
        s.w.document.body.innerHTML = F.SITES[id].html.match(/<body>([\s\S]*)<\/body>/)[1];
        await new Promise((resolve) => setTimeout(resolve, 300));
        assert.equal(s.disconnected, 1);
        assert.equal(s.calls.length, 1);
        assert(s.element("gate"));
        assert(s.element("out").hidden);
        assert.deepEqual([...s.element("panel").querySelectorAll("button:not([hidden])")].map((b) =>
          b.getAttribute("aria-label") || b.textContent), ["Close"]); // one Close: the header's
      } finally { await s.close(); }
    }
  });
  test("Panel never shows 8 characters in a row of the token body through label, list or bold splits (GPT round 5)", async () => {
    const lower = "hf_" + "Abcd" + "Efgh" + "Ijkl" + "Mnop", upper = "hf_" + "ABCD" + "EFGH" + "IJKL" + "MNOP";
    const e = F.SITES["lichess-analysis"].expect;
    for (const [token, analysis] of [
      [lower, ["hf_", "Abcd:", "Efgh:", "Ijkl:", "Mnop:"].join("\n")], // the round-5 probe
      [lower, ["hf_", "ABCD:", "EFGH:", "IJKL:", "MNOP:"].join("\n")], // label headings were recased to "Abcd"
      [upper, ["hf_", "ABCD:", "EFGH:", "IJKL:", "MNOP:"].join("\n")],
      [lower, ["- Abcd", "- Efgh", "- Ijkl", "- Mnop"].join("\n")],
      [lower, "**Abcd**\n**Efgh**\n**Ijkl**\n**Mnop**"],
      [lower, "1. Abcd\n2. Efgh\n3. Ijkl\n4. Mnop"],
    ]) {
      const s = await panelFixture("lichess-analysis");
      try {
        await s.open();
        s.click("explain");
        await s.reply({ result: bg.normalized([{ fen: e.replyFen, analysis, best_move_san: null }], "boneyland", s.calls[0], "boneyland", 1, token) });
        assert(s.element("analysis"), "the result is shown");
        const shown = s.root.textContent.replace(/[^A-Za-z0-9]/g, ""), body = token.slice(3);
        for (let i = 0; i + 8 <= body.length; i++) assert(!shown.includes(body.slice(i, i + 8)), JSON.stringify(analysis) + " shows " + body.slice(i, i + 8));
      } finally { await s.close(); }
    }
  });
  test("An unchanged daily game board stays closed after an SPA move to /analysis; a new board opens (GPT round 5)", async () => {
    const s = await panelFixture("chesscom-daily");
    try {
      const tick = () => new Promise((resolve) => setTimeout(resolve, 1250));
      assert(s.element("launcher").hidden);
      s.w.history.pushState({}, "", "/analysis");
      await tick();
      assert(s.element("launcher").hidden, "same daily board under /analysis");
      s.w.document.dispatchEvent(new s.w.Event("pointerdown"));
      await tick();
      assert(s.element("launcher").hidden, "after a click");
      assert.equal(s.w.AQ.readPosition().gate, "in_progress");
      assert.equal(s.calls.length, 0);
      // Positive control: the standalone analysis page with its own new board.
      s.w.document.body.innerHTML = F.SITES["chesscom-analysis"].html.match(/<body>([\s\S]*)<\/body>/)[1];
      await tick();
      await s.open();
      s.click("best");
      assert.equal(s.calls.length, 1);
      assert.equal(s.calls[0].moves, F.SITES["chesscom-analysis"].expect.moves);
    } finally { await s.close(); }
  });

  // --- Post-round-5 fixes, logic ---
  test("A slow getPrefs (1.1 s, a waking worker) never re-shows the launcher while the panel opens (Fable round 5)", async () => {
    const s = await panelFixture("lichess-analysis", { prefsDelay: 1100 });
    try {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      for (let i = 0; i < 60 && s.element("launcher").hidden; i++) await sleep(50);
      assert(!s.element("launcher").hidden, "the launcher shows once prefs arrive");
      s.element("launcher").click();
      for (let t = 0; t < 1600; t += 50) {
        assert(s.element("launcher").hidden, `launcher shown ${t} ms into the open`);
        await sleep(50);
      }
      assert(!s.element("panel").hidden, "the panel is open");
      assert(s.element("launcher").hidden);
    } finally { await s.close(); }
  });

  // --- The answer card (docs/output-format.md), UI half ---
  // Every card here is fake data shaped like the contract, handed over by a stand-in AQ.tidy(). The best-move text is
  // the hand-written formatter text of the mockup; Queen's reply under it is the real boneyland recording.
  const recording = (s) => bg.normalized(F.boneyland, "boneyland", s.calls[0], "boneyland", 16);
  const texts = (el, sel) => [...el.querySelectorAll(sel)].map((n) => n.textContent);
  const parts = (s) => [...s.element("card").children].map((el) => el.dataset.testid.slice(3));
  // Explain 3.Bc4 on the lichess-analysis fixture: Queen's reply is for the position before it.
  const before = { ...result, fen: F.NC6, analysis: "The best move is 3.Bb5, pinning the knight.\n\nThe alternative 3.Bc4 is also sound.",
    evaluationText: "White is slightly better by approximately 0.3 pawns.", criticalLine: "3.Bb5 a6 4.Ba4 Nf6" };
  async function carded(id, ask, base, extra, options) {
    const s = await panelFixture(id, options);
    await s.open();
    s.tidy(extra);
    s.click(ask);
    await s.reply({ result: typeof base === "function" ? base(s) : base });
    assert.equal(s.element("out").dataset.state, "result");
    return s;
  }

  test("Card, best move: verdict, estimate chip, why, main line, key idea, other moves, then Queen's full answer collapsed", async () => {
    const s = await carded("lichess-recorded", "best", recording, BEST);
    try {
      assert.equal(s.element("headline").textContent, "Queen plays 4.Nxe5");
      assert.equal(s.element("verdict"), null);
      assert.deepEqual(parts(s), ["estimate", "position", "why", "idea", "others", "full", "by"]);
      // The estimate: a chip for sighted readers, hidden from screen readers, which get it in words.
      const chip = s.element("estimate").querySelector(".chip");
      assert.deepEqual([chip.textContent, chip.className, chip.getAttribute("aria-hidden")], ["+1.51", "chip w", "true"]);
      assert.deepEqual(texts(s.element("estimate"), "p"), ["plus 1.51, White is better", "Queen's estimate after 4.Nxe5"]);
      assert.equal(s.element("estimate").querySelector("p .sr").textContent, "plus 1.51, ");
      // Headings and lists are real elements.
      assert.deepEqual(texts(s.element("card"), "h4").slice(0, 4), ["Main line", "Why 4.Nxe5", "Key idea", "Other moves"]);
      assert.deepEqual(texts(s.element("why"), "ul > li"), BEST.card.why);
      assert.equal(s.element("line").textContent, "4.Nxe5 Qf6 5.O-O Ne6 6.d4 d6");
      assert.deepEqual(texts(s.element("line"), "span"), ["4.Nxe5 Qf6", "5.O-O Ne6", "6.d4 d6"], "one unit per move number");
      assert.deepEqual(texts(s.element("line"), "b"), ["Nxe5"], "Queen's move is marked");
      assert.equal(s.element("line-note"), null);
      assert.equal(s.element("idea").querySelector("p").textContent, BEST.card.idea);
      assert.deepEqual(texts(s.element("others"), "ul > li .mv"), ["4.O-O", "4.c3"]);
      assert.deepEqual([...s.element("others").querySelectorAll(".tag")].map((t) => [t.textContent, t.className]), [["Slightly worse", "tag"], ["Weakest", "tag bad"]]);
      assert.deepEqual(texts(s.element("others"), "ul > li > p"), BEST.card.others.map((o) => o.reason));
      // Queen's full answer: collapsed, with the original rendering and the evaluation sentence, shown once.
      const full = s.element("full");
      assert.equal(full.localName, "details");
      assert.equal(full.open, false);
      assert.equal(full.querySelector("summary").textContent, "Queen's full answer");
      assert(full.contains(s.element("analysis")) && full.contains(s.element("eval")));
      assert.equal(s.element("analysis").querySelectorAll("p").length, 4, "Queen's four paragraphs");
      assert.match(s.element("analysis").textContent, /^The root position is a sharp[\s\S]*complete development comfortably\.$/);
      assert.equal(s.element("eval").textContent, "White is better by approximately 1.51 pawns, retaining the extra pawn and a modest space advantage after the best play.");
      assert.equal(s.root.querySelectorAll('[data-testid="aq-eval"]').length, 1);
      assert.equal(s.element("eval").previousElementSibling.textContent, "Evaluation");
      assert.equal(s.element("by").textContent, "The move, the estimate and the line are Queen's own. Chrome's built-in AI shortened the rest on this device.");
      assert.equal(s.element("no-card"), null);
      assert.equal(s.element("card").querySelector("dl, table, a, img"), null);
    } finally { await s.close(); }
  });
  test("Card: the who-wrote-what line follows card.source, and says nothing about Chrome's AI for rules", async () => {
    const line = async (source) => {
      const s = await carded("lichess-recorded", "best", recording, { ...BEST, card: { ...BEST.card, source } });
      try { return s.element("by")?.textContent ?? null; } finally { await s.close(); }
    };
    const rules = await line("rules");
    assert.equal(rules, "The move, the estimate and the line are Queen's own. The rest is picked from Queen's sentences.");
    assert.doesNotMatch(rules, /Chrome|\bAI\b|device/);
    assert.equal(await line("mixed"), "The move, the estimate and the line are Queen's own. Chrome's built-in AI shortened part of the rest on this device, and the other points are Queen's own sentences.");
    assert.match(await line("nano"), /Chrome's built-in AI shortened the rest on this device\.$/);
    // A card that doesn't say who wrote it is not shown at all.
    for (const source of ["gpt", undefined, "__proto__"]) assert.equal(await line(source), null, String(source));
  });
  test("Card, Explain and Queen agrees: no sub-line, and the reasons follow the verdict", async () => {
    const s = await carded("lichess-analysis", "explain", { ...before, best: { san: "Bc4", uci: "f1c4", source: "structured" }, criticalLine: "3.Bc4 Bc5" },
      { ...EXPLAIN, promising: ["Bb5", "d4"], card: { ...EXPLAIN.card, others: [{ san: "Bb5", tag: "Also good", reason: "Pins the knight." }] } }); // a stray played note is ignored
    try {
      assert.equal(s.element("headline").textContent, "Queen agrees with 3.Bc4");
      assert.equal(s.element("verdict"), null, "\"This is its explanation.\" is gone when Why follows");
      assert.equal(s.element("played"), null);
      assert.deepEqual(parts(s), ["estimate", "position", "why", "others", "full", "by"]); // no key idea: Queen stated none
      assert.equal(s.element("why").querySelector("h4").textContent, "Why 3.Bc4");
      assert.deepEqual(texts(s.element("others"), ".mv"), ["3.Bb5", "3.d4"]);
      assert.deepEqual(texts(s.element("others"), "li"), ["3.Bb5 Also goodPins the knight.", "3.d4 "], "a move with nothing said about it is listed bare");
    } finally { await s.close(); }
  });
  test("Card, Explain and Queen prefers another move: Queen's note on the played move comes first, with no sub-line, and leaves Other moves", async () => {
    const s = await carded("lichess-analysis", "explain", { ...before, best: { san: "Bb5", uci: "f1b5", source: "structured" } }, EXPLAIN);
    try {
      assert.equal(s.element("headline").textContent, "3.Bc4 was played. Queen prefers 3.Bb5.");
      assert.equal(s.element("verdict"), null, "the note itself follows, so no line announces it");
      assert.deepEqual(parts(s), ["played", "estimate", "position", "why", "others", "full", "by"]);
      assert.equal(s.element("played").querySelector("h4").textContent, "Queen on 3.Bc4");
      assert.deepEqual([...s.element("played").querySelectorAll(".tag")].map((t) => [t.textContent, t.className]), [["Also good", "tag good"]]);
      assert.equal(s.element("played").querySelector("p").textContent, "Develops the bishop toward f7.");
      // Every heading names the move it is about.
      assert.equal(s.element("why").querySelector("h4").textContent, "Why 3.Bb5");
      assert.equal(s.element("estimate").querySelector("p.sub").textContent, "Queen's estimate after 3.Bb5");
      assert.deepEqual(texts(s.element("others"), ".mv"), ["3.d4"], "the played move is not listed twice");
      assert.deepEqual(texts(s.element("line"), "b"), ["Bb5"]);
    } finally { await s.close(); }
  });
  test("Card, Explain and Queen has no note on the played move: \"Queen can't judge\" stays and there is no note", async () => {
    const unlisted = { ...EXPLAIN, promising: ["d4"], card: { ...EXPLAIN.card, played: null } };
    // A note with neither a tag nor a reason says nothing, and a note about some other move is not about the played one.
    const silent = { ...EXPLAIN, card: { ...EXPLAIN.card, played: { san: "Bc4", tag: null, reason: "" } } };
    const other = { ...EXPLAIN, card: { ...EXPLAIN.card, played: { san: "d4", tag: "Also good", reason: "Opens the center." } } };
    for (const [extra, moves] of [[unlisted, ["3.d4"]], [silent, ["3.Bc4", "3.d4"]], [other, ["3.Bc4", "3.d4"]]]) {
      const s = await carded("lichess-analysis", "explain", { ...before, best: { san: "Bb5", uci: "f1b5", source: "structured" } }, extra);
      try {
        assert.equal(s.element("verdict").textContent, "This explains Bb5. Queen can't judge Bc4 directly.");
        assert.equal(s.element("played"), null);
        assert.deepEqual(parts(s), ["estimate", "position", "why", "others", "full", "by"]);
        assert.deepEqual(texts(s.element("others"), ".mv"), moves);
      } finally { await s.close(); }
    }
  });
  test("Card, board-only read: no move number in any label, and the card's sentences follow the main line's rule", async () => {
    const extra = { promising: ["c5", "e6"], estimate: { ahead: null, words: "About equal", number: null },
      card: { source: "nano", why: ["Meets 1.e4 in the center and frees the bishop.", "After 2.Nf3 Black defends with 2...Nc6."],
        idea: "Develop, then castle after 3.Bc4 Bc5; the estimate is 0.15 pawns.", others: [{ san: "c5", tag: "Also good", reason: "1...c5 fights for d4 from the side." }] } };
    const base = { ...result, fen: F.E4, best: { san: "e5", source: "structured" }, evaluationText: "Equal for White and Black: about 0.15 pawns either way." };
    // Numbers nobody can vouch for: dropped from the line and from the card's sentences. A decimal is not a move number.
    const s = await carded("lichess-board-side", "best", { ...base, criticalLine: "14...e5 15.Nf3 Nc6" }, extra);
    try {
      assert.equal(s.element("headline").textContent, "Queen plays e5");
      assert.equal(s.element("why").querySelector("h4").textContent, "Why e5");
      assert.deepEqual(texts(s.element("others"), ".mv"), ["c5", "e6"]);
      assert.equal(s.element("line").textContent, "e5 Nf3 Nc6");
      assert.deepEqual(texts(s.element("line"), "span"), ["e5", "Nf3", "Nc6"]);
      assert.equal(s.element("line-note"), null);
      assert.deepEqual(texts(s.element("why"), "li"), ["Meets e4 in the center and frees the bishop.", "After Nf3 Black defends with Nc6."]);
      assert.equal(s.element("idea").querySelector("p").textContent, "Develop, then castle after Bc4 Bc5; the estimate is 0.15 pawns.");
      assert.deepEqual(texts(s.element("others"), "li > p"), ["c5 fights for d4 from the side."]);
      // "About equal" has no number, so no chip.
      assert.equal(s.element("estimate").querySelector(".chip"), null);
      assert.deepEqual(texts(s.element("estimate"), "p"), ["About equal", "Queen's estimate after e5"]);
      for (const t of texts(s.element("card"), "h4, li, p, .mv, .moves").filter((t) => !s.element("full").textContent.includes(t)))
        assert.doesNotMatch(t, /\d+\.(?:\.\.)?[A-Za-z]/, "a move number the extension wrote");
    } finally { await s.close(); }
    // Numbered from the asked position: the line says so, and the sentences keep the numbers that match it.
    const counted = await carded("lichess-board-side", "best", { ...base, criticalLine: "1...e5 2.Nf3 Nc6" }, extra);
    try {
      assert.equal(counted.element("line").textContent, "1...e5 2.Nf3 Nc6");
      assert.deepEqual(texts(counted.element("line"), "span"), ["1...e5", "2.Nf3 Nc6"]);
      assert.equal(counted.element("line-note").textContent, "Numbered from this position");
      assert.deepEqual(texts(counted.element("why"), "li"), extra.card.why);
      assert.equal(counted.element("why").querySelector("h4").textContent, "Why e5");
    } finally { await counted.close(); }
  });
  test("Card null, no clear move: the caveats, one line saying why, and Queen's full answer open", async () => {
    const s = await carded("lichess-analysis", "best", { ...result, best: null, suggestion: { san: "Be7", source: "prose_unverified" }, truncated: true,
      analysis: "The best move is 3...Be7, developing.", evaluationText: "Black is slightly worse by approximately 0.21 pawns." },
      { card: null, estimate: { ahead: "w", words: "White is slightly better", number: "+0.21" }, promising: ["Nf6"] });
    try {
      assert.equal(s.element("headline").textContent, "Queen didn't name a clear move");
      assert(s.element("truncated") && s.element("other-server"));
      assert.equal(s.element("suggestion").textContent, "Queen's text suggests 3...Be7 (unverified)");
      assert.deepEqual(parts(s), ["position", "no-card", "full"], "the board, and no estimate, reasons, idea or other moves");
      assert.equal(s.element("board").querySelector(".arrow"), null, "no checked move, so no arrow");
      assert.equal(s.element("board-note").textContent, "This is the position Queen was asked about.");
      assert.equal(s.element("no-card").textContent, "There are no short points, because Queen's move couldn't be checked.");
      assert.equal(s.element("full").open, true);
      assert.equal(s.element("analysis").textContent, "The best move is 3...Be7, developing.");
      assert.equal(s.element("eval").textContent, "Black is slightly worse by approximately 0.21 pawns.", "the sentence is in the full answer");
      assert(s.element("full").contains(s.element("eval")));
      assert.equal(s.element("by"), null);
    } finally { await s.close(); }
  });
  test("Card null with a checked move, a missing AQ.tidy and a malformed card all show the checked sections with the full answer open", async () => {
    const base = { ...result, evaluationText: "White is better by approximately 1.2 pawns.", criticalLine: "3...Be7 4.O-O Nf6" };
    const est = { estimate: { ahead: "w", words: "White is better", number: "+1.2" } };
    for (const [name, extra] of [["card null", { card: null, ...est }], ["no AQ.tidy", undefined], ["tidy rejects", "reject"], ["tidy resolves with nothing", "nothing"],
      ["no why", { card: { source: "rules", why: [], idea: "x", others: [] }, ...est }], ["why of the wrong type", { card: { source: "nano", why: "Develops.", idea: "" }, ...est }],
      ["a card that is a string", { card: "<b>Develops</b>", ...est }]]) {
      const s = await panelFixture("lichess-analysis");
      try {
        await s.open();
        if (extra === "reject") s.w.AQ.tidy = () => Promise.reject(new Error("formatter failed"));
        else if (extra === "nothing") s.w.AQ.tidy = async () => undefined;
        else if (extra) s.tidy(extra);
        else delete s.w.AQ.tidy;
        s.click("best");
        await s.reply({ result: base });
        assert.equal(s.element("headline").textContent, "Queen plays 3...Be7", name);
        // With no estimate from the worker there is no estimate row. Queen's sentence is in the open answer either way.
        assert.deepEqual(parts(s), [...(extra?.estimate ? ["estimate"] : []), "position", "no-card", "full"], name);
        if (extra?.estimate) assert.equal(s.element("estimate").querySelector(".chip").textContent, "+1.2", name);
        assert.equal(s.element("no-card").textContent, "There are no short points for this answer.", name);
        assert.equal(s.element("full").open, true, name);
        assert.equal(s.element("analysis").textContent, "Develop the bishop.", name);
        assert.equal(s.element("line").textContent, "3...Be7 4.O-O Nf6", name);
        assert.deepEqual(texts(s.element("full"), '[data-testid="aq-eval"]'), [base.evaluationText], name);
        assert.equal(s.element("by"), null, name);
      } finally { await s.close(); }
    }
  });
  test("Card estimate: Black ahead is a dark chip with a true minus, and an estimate off the contract is not shown", async () => {
    const sentence = "Black is clearly better by approximately 2.4 pawns.";
    const shown = async (estimate, evaluationText = sentence) => {
      const s = await carded("lichess-recorded", "best", (s) => ({ ...recording(s), evaluationText }), { ...BEST, estimate });
      try {
        const est = s.element("estimate"), chip = est?.querySelector(".chip");
        assert.deepEqual(texts(s.element("full"), '[data-testid="aq-eval"]'), evaluationText ? [evaluationText] : [], "Queen's sentence stays in the full answer");
        return [chip ? [chip.textContent, chip.className, chip.getAttribute("aria-hidden")] : null, ...(est ? texts(est, "p") : [])];
      } finally { await s.close(); }
    };
    const black = [["−2.4", "chip b", "true"], "minus 2.4, Black is clearly better", "Queen's estimate after 4.Nxe5"];
    assert.deepEqual(await shown({ ahead: "b", words: "Black is clearly better", number: "−2.4" }), black);
    // A hyphen for the minus, or no sign at all: the panel writes the sign from the side that is ahead.
    assert.deepEqual(await shown({ ahead: "b", words: "Black is clearly better", number: "-2.4" }), black);
    assert.deepEqual(await shown({ ahead: "b", words: "Black is clearly better", number: "2.4" }), black);
    assert.deepEqual(await shown({ ahead: "b", words: "Black is clearly better", number: null }), [null, "Black is clearly better", "Queen's estimate after 4.Nxe5"]);
    assert.deepEqual(await shown({ ahead: null, words: "About equal", number: null }, "Equal for White and Black: balanced."), [null, "About equal", "Queen's estimate after 4.Nxe5"]);
    for (const [why, estimate] of Object.entries({
      "no estimate": null,
      "a number that is not in Queen's sentence": { ahead: "b", words: "Black is clearly better", number: "−9.9" },
      "a sign for the other side": { ahead: "b", words: "Black is clearly better", number: "+2.4" },
      "words outside the fixed wording": { ahead: "b", words: "Black is winning <b>easily</b>", number: "−2.4" },
      "the side and the words disagree": { ahead: "w", words: "Black is clearly better", number: "+2.4" },
      "a number with markup": { ahead: "b", words: "Black is clearly better", number: "−2.4<i>" },
      "a number that is not a string": { ahead: "b", words: "Black is clearly better", number: -2.4 },
      "an unknown side": { ahead: "x", words: "Black is clearly better", number: "−2.4" },
      "equal in other words": { ahead: null, words: "Dead level", number: null },
    })) assert.deepEqual(await shown(estimate), [null], why);
    // With no evaluation sentence there is no estimate at all.
    assert.deepEqual(await shown({ ahead: "b", words: "Black is clearly better", number: "−2.4" }, null), [null]);
  });
  test("Card: formatter strings with HTML or Markdown are shown as text, and only checked moves and the five fixed tags are shown", async () => {
    const evil = ['<img src=x onerror="window.aqExecuted=1">', "**bold** _em_ `code` [click](javascript:alert(1))", "<script>window.aqExecuted=1</script># Heading\n- item"];
    const s = await carded("lichess-recorded", "best", recording, {
      // Queen's list, as handed over: an illegal move, a repeat, the best move itself and junk are all dropped.
      promising: ["O-O", "Qh5", "O-O", "Nxe5", "<b>c3</b>", "c3", "d3", "d4"], estimate: BEST.estimate,
      card: { source: "nano", why: evil, idea: evil[0] + evil[1],
        others: [{ san: "O-O", tag: "<b>Winning</b>", reason: evil[0] }, { san: "c3", tag: "constructor", reason: evil[1] }, { san: "d3", tag: "Much worse", reason: evil[2] },
          { san: "Qxf7#", tag: "Also good", reason: "A move that is not on Queen's list." }] },
    });
    try {
      assert.deepEqual(texts(s.element("why"), "li"), evil.map((t) => t.trim()));
      assert.equal(s.element("idea").querySelector("p").textContent, evil[0] + evil[1]);
      assert.deepEqual(texts(s.element("others"), ".mv"), ["4.O-O", "4.c3", "4.d3"], "at most three, each legal here and on Queen's list");
      assert.deepEqual(texts(s.element("others"), ".tag"), ["Much worse"], "a tag outside the fixed five is not shown");
      assert.deepEqual(texts(s.element("others"), "li > p"), evil.map((t) => t.trim()));
      // Nothing in the card's short text became an element: only the card's own fixed structure is there.
      const card = s.element("card");
      const own = new Set(["SECTION", "DIV", "H4", "P", "UL", "LI", "SPAN", "B", "DETAILS", "SUMMARY", "BUTTON"]); // BUTTON: a move in the main line
      for (const el of card.querySelectorAll("*")) if (!s.element("analysis").contains(el) && !s.element("board").contains(el) && el !== s.element("board")) assert(own.has(el.tagName), el.tagName);
      for (const el of s.element("board").querySelectorAll("*")) assert(["rect", "path", "text"].includes(el.tagName) && el.children.length === 0, el.tagName);
      // The only elements inside the short text are the glossary's own marks.
      for (const el of card.querySelectorAll('[data-testid="aq-why"] li, [data-testid="aq-idea"] p, [data-testid="aq-others"] li > p'))
        assert([...el.querySelectorAll("*")].every(isTerm), el.textContent);
      assert.equal(card.querySelector("img, script, a, strong, em, code, [onerror], [href], [src]"), null);
      assert.equal(s.w.aqExecuted, undefined);
      for (const file of ["content/panel.js", "content/glossary.js"])
        assert.doesNotMatch(read(file), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment/, file + " has no HTML-parsing sink");
    } finally { await s.close(); }
  });
  test("Tidying: the status is announced politely, Cancel still works, and the answer is then rendered once and never rewritten", async () => {
    const s = await panelFixture("lichess-recorded");
    try {
      await s.open();
      let release, tidied = 0;
      s.w.AQ.tidy = (r) => new Promise((resolve) => { tidied++; release = () => resolve({ ...r, ...BEST }); });
      const region = s.element("status");
      s.click("best");
      const base = recording(s);
      s.events.message({ result: base });
      await sleep(50);
      assert.equal(s.element("out").dataset.state, "thinking", "a formatter that answers at once never changes the status");
      await sleep(300);
      // Slow: the same polite live region says so, in short copy, and Cancel is still there.
      assert.equal(s.element("out").dataset.state, "tidying");
      assert.equal(s.element("status"), region);
      assert.equal(region.getAttribute("role"), "status");
      assert.deepEqual(texts(region, "p"), ["Queen has answered.", "Position after 3...Nd4, White to move", "Shortening it on this device."]);
      assert.equal(s.element("headline"), null, "nothing of the answer is shown yet");
      assert.equal(s.element("card"), null);
      assert(!s.element("cancel").hidden);
      // A second reply or a repeat click while tidying changes nothing.
      s.events.message({ result: { ...base, best: { san: "O-O", source: "structured" } } });
      s.click("best");
      assert.equal(s.calls.length, 1);
      assert.equal(tidied, 1);
      // Every write to the result from here on: the answer goes in once, complete.
      let headlines = 0, cards = 0, later = 0, done = false;
      const seen = new s.w.MutationObserver((records) => {
        for (const r of records) {
          if (done) later++;
          for (const n of r.addedNodes) {
            if (n.nodeType !== 1) continue;
            headlines += n.matches('[data-testid="aq-headline"]') + n.querySelectorAll('[data-testid="aq-headline"]').length;
            cards += n.matches('[data-testid="aq-card"]') + n.querySelectorAll('[data-testid="aq-card"]').length;
          }
        }
      });
      seen.observe(s.element("out"), { subtree: true, childList: true, characterData: true });
      release();
      await sleep(30);
      assert.equal(s.element("out").dataset.state, "result");
      assert.equal(s.element("headline").textContent, "Queen plays 4.Nxe5");
      assert.deepEqual(texts(s.element("why"), "li"), BEST.card.why);
      const html = s.element("out").textContent;
      done = true;
      await sleep(400);
      seen.disconnect();
      assert.deepEqual([headlines, cards, later], [1, 1, 0], "one render, and no write after it");
      assert.equal(s.element("out").textContent, html);

      // Cancel while tidying: the answer is dropped, also when the formatter resolves later.
      s.w.AQ.tidy = (r) => new Promise((resolve) => { release = () => resolve({ ...r, ...BEST }); });
      s.click("ask-again");
      s.events.message({ result: base });
      await sleep(320);
      assert.equal(s.element("out").dataset.state, "tidying");
      s.click("cancel");
      assert(s.element("out").hidden);
      release();
      await sleep(350);
      assert(s.element("out").hidden, "a late formatter result is not shown");
      assert.equal(s.element("headline"), null);
      // Closing the panel while tidying keeps it: the answer is there when the panel is opened again.
      s.click("best");
      s.events.message({ result: base });
      await sleep(20);
      s.click("close");
      await settle();
      release();
      await sleep(50);
      assert.equal(s.element("launcher").dataset.state, "ready");
      await s.open();
      assert.equal(s.element("headline").textContent, "Queen plays 4.Nxe5");
      assert.deepEqual(texts(s.element("why"), "li"), BEST.card.why);
    } finally { await s.close(); }
  });
  test("Warm-up: an ask starts this window's model (AQ.warm) unless getPrefs says the worker writes the card", async () => {
    for (const [workerFormats, expected] of [[undefined, 1], [false, 1], [true, 0]]) {
      const s = await panelFixture("lichess-recorded", { workerFormats });
      try {
        let warmed = 0;
        s.w.AQ.warm = () => { warmed++; };
        await s.open();
        s.click("best");
        assert.equal(s.calls.length, 1);
        assert.equal(warmed, expected, String(workerFormats));
      } finally { await s.close(); }
    }
  });
  test("Tidying: the worker's \"tidying\" status shows the same copy after a quarter of a second, and never when the answer follows at once", async () => {
    const s = await panelFixture("lichess-recorded");
    try {
      await s.open();
      s.click("best");
      const withCard = { ...recording(s), ...BEST }; // the worker built the card: AQ.tidy has nothing to add
      s.events.message({ status: "tidying" });
      await sleep(100);
      assert.equal(s.element("out").dataset.state, "thinking");
      await sleep(250);
      assert.equal(s.element("out").dataset.state, "tidying");
      assert.deepEqual(texts(s.element("status"), "p"), ["Queen has answered.", "Position after 3...Nd4, White to move", "Shortening it on this device."]);
      assert(!s.element("cancel").hidden);
      await s.reply({ result: withCard });
      assert.equal(s.element("out").dataset.state, "result");
      assert.deepEqual(texts(s.element("why"), "li"), BEST.card.why);
      // The quick path: status and answer within 250 ms. The status never shows, and nothing is written after the answer.
      s.click("ask-again");
      s.events.message({ status: "tidying" });
      await s.reply({ result: withCard });
      assert.equal(s.element("out").dataset.state, "result");
      const shown = s.element("out").textContent;
      await sleep(400);
      assert.equal(s.element("out").dataset.state, "result", "the late timer leaves the answer alone");
      assert.equal(s.element("out").textContent, shown);
    } finally { await s.close(); }
  });
  test("Card with the existing states: cut off, taken from Queen's text, and stale all keep working around it", async () => {
    const s = await carded("lichess-recorded", "best", (s) => ({ ...recording(s), truncated: true, best: { san: "Nxe5", uci: "f3e5", source: "prose_verified" } }), BEST);
    try {
      const ids = [...s.element("out").querySelectorAll("[data-testid]")].map((el) => el.dataset.testid);
      const at = (id) => ids.indexOf("aq-" + id);
      for (const id of ["truncated", "stale", "from-text", "card"]) assert(at(id) > at("headline"), id);
      assert(at("truncated") < at("card") && at("stale") < at("card") && at("from-text") < at("card"), "caveats come before the card");
      assert(at("card") < ids.indexOf("aq-copy-fen") && ids.indexOf("aq-copy-fen") < at("result-footer"));
      assert.equal(s.element("from-text").textContent, "This move was taken from Queen's text.");
      assert(s.element("stale").hidden);
      s.w.document.body.innerHTML = bodyOf("lichess-start");
      await sleep(350);
      assert(!s.element("stale").hidden);
      assert.match(s.element("live").textContent, /board has moved/i);
      assert(s.element("ask-again").disabled && s.element("other-server").disabled);
      assert.deepEqual(texts(s.element("why"), "li"), BEST.card.why, "the stale card is still readable");
      s.click("stale-reask");
      assert.equal(s.calls.length, 2);
    } finally { await s.close(); }
  });

  // --- 1.0.1: honest ask labels, the lichess link, asks that outlive the panel, the review request ---
  const launcher = (s) => {
    const el = s.element("launcher");
    return { hidden: el.hidden, state: el.dataset.state || "", text: el.lastChild.textContent, name: el.getAttribute("aria-label"), said: s.element("launcher-live").textContent };
  };
  const idle = { hidden: false, state: "", text: "Ask Queen", name: null, said: "" };
  const tick = () => sleep(1250); // one launcher tick
  const go = (s, id) => { s.w.history.pushState({}, "", F.SITES[id].url); s.w.document.body.innerHTML = bodyOf(id); };

  test("Ask labels promise only what Queen can answer, and say so before the wait", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      assert.deepEqual([...s.element("ask").querySelectorAll(".row .btn")].map((b) => b.textContent), ["Would Queen play 3.Bc4?", "Queen's move for Black"]);
      assert.equal(s.element("expect").textContent, "Queen always explains its own move. It comments on Bc4 only if it considered it.");
      assert(s.element("explain").compareDocumentPosition(s.element("expect")) & 4, "the line follows the buttons");
      // The words that promised a verdict, or an engine's best move, are in no string the panel shows.
      assert.doesNotMatch(source().replace(/\/\/.*$/gm, ""), /Explain \$\{|Best move|comes first/);
    } finally { await s.close(); }
    // Nothing was played yet: one ask, and nothing to compare with.
    const start = await panelFixture("lichess-start");
    try {
      await start.open();
      assert.equal(start.element("best").textContent, "Queen's move for White");
      assert.equal(start.element("explain"), null);
      assert.equal(start.element("expect"), null);
    } finally { await start.close(); }
    const unknown = await panelFixture("lichess-board-unknown");
    try {
      await unknown.open();
      assert.deepEqual([unknown.element("best").textContent, unknown.element("best").disabled], ["Queen's move", true]);
      assert.match(unknown.element("ask").textContent, /can only give its move for this position/);
    } finally { await unknown.close(); }
  });
  test("Result links to lichess analysis for the position Queen analysed, and only for a strict FEN", async () => {
    const link = async (ask, r) => {
      const s = await panelFixture("lichess-analysis");
      try {
        await s.open();
        s.click(ask);
        await s.reply({ result: r });
        assert.equal(s.element("out").dataset.state, "result");
        const a = s.element("lichess"), ids = [...s.element("out").querySelectorAll("[data-testid]")].map((el) => el.dataset.testid);
        if (a) assert(ids.indexOf("aq-ask-again") < ids.indexOf("aq-lichess") && ids.indexOf("aq-lichess") < ids.indexOf("aq-result-footer"), "with Copy FEN and Ask again");
        return a && [a.localName, a.getAttribute("href"), a.target, a.rel, a.textContent];
      } finally { await s.close(); }
    };
    const to = (fen) => ["a", "https://lichess.org/analysis/standard/" + fen.replace(/ /g, "_"), "_blank", "noopener noreferrer", "Check with an engine on lichess (opens in a new tab)"];
    assert.deepEqual(await link("best", result), to(F.ITALIAN));
    assert.equal(to(F.ITALIAN)[1], "https://lichess.org/analysis/standard/r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R_b_KQkq_-_3_3");
    // Explain: the position before the move that was played.
    assert.deepEqual(await link("explain", { ...result, fen: F.NC6, best: { san: "Bb5", uci: "f1b5", source: "structured" } }), to(F.NC6));
    // No clear move still has a position to check.
    assert.deepEqual(await link("best", { ...result, best: null }), to(F.ITALIAN));
    // Anything that is not strictly a FEN never becomes part of an address.
    for (const fen of [F.ITALIAN + "?next=//evil.example", F.ITALIAN + "#<script>", "../../login", "javascript:alert(1)", F.ITALIAN + " ", "", null, 7])
      assert.equal(await link("best", { ...result, fen }), null, String(fen));
    const manifest = JSON.parse(read("manifest.json"));
    assert.deepEqual([manifest.permissions, manifest.host_permissions.some((h) => /lichess|chromewebstore/.test(h))], [["storage"], false], "a link needs no permission");
  });
  test("Closing the panel keeps the ask running: the launcher says Thinking…, then Answer ready, and reopening shows the answer", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      assert.deepEqual(launcher(s), idle);
      assert.equal(s.element("launcher-live").getAttribute("role"), "status", "a polite region that exists before it is written to");
      assert.equal(s.element("panel").contains(s.element("launcher-live")), false, "outside the hidden panel");
      await s.open();
      s.click("best");
      s.click("close");
      await settle();
      assert.equal(s.disconnected, 0, "the port stays open");
      assert.deepEqual(launcher(s), { hidden: false, state: "thinking", text: "Thinking…", name: "Ask Queen: Thinking…", said: "" });
      await tick();
      assert.equal(s.disconnected, 0, "a launcher tick on the same page leaves it alone");
      await s.reply({ result });
      assert.deepEqual(launcher(s), { hidden: false, state: "ready", text: "Answer ready", name: "Ask Queen: Answer ready", said: "Queen's answer is ready." });
      assert.equal(s.calls.length, 1);
      await s.open();
      assert(s.element("launcher").hidden);
      assert.deepEqual({ ...launcher(s), hidden: false }, idle, "the launcher is plain again once the answer is seen");
      assert.equal(s.element("headline").textContent, "Queen plays 3...Be7");
      assert.equal(s.root.activeElement, s.element("out"), "focus goes to the answer");
      assert(s.element("stale").hidden);
      // Seen: closing again leaves a plain launcher, and the answer stays for next time.
      s.click("close");
      await settle();
      assert.deepEqual(launcher(s), idle);
      await s.open();
      assert.equal(s.element("headline").textContent, "Queen plays 3...Be7");
      assert.equal(s.root.activeElement, s.element("panel"));
      // Reopened mid-ask: the thinking view is still there, with Cancel, and the same ask is not sent twice.
      s.click("ask-again");
      s.click("close");
      await settle();
      await s.open();
      assert.equal(s.element("out").dataset.state, "thinking");
      s.click("best");
      assert.equal(s.calls.length, 2);
      s.click("cancel");
      assert.equal(s.disconnected, 2, "Cancel still aborts (and the first port was closed when its answer came)");
      s.click("close");
      await settle();
      assert.deepEqual(launcher(s), idle);
    } finally { await s.close(); }
  });
  test("An error that arrives while the panel is closed shows on the launcher, and a board that moved meanwhile marks the answer stale", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("best");
      s.click("close");
      await settle();
      await s.reply({ error: { code: "timeout" } });
      assert.deepEqual(launcher(s), { hidden: false, state: "failed", text: "Couldn't answer", name: "Ask Queen: Couldn't answer", said: "Queen couldn't answer." });
      await s.open();
      assert.equal(s.element("out").dataset.code, "timeout");
      assert.match(s.element("error").textContent, /Queen took too long/);
      // Stepping to another move on the same page does not abort the ask. The answer is for the earlier position.
      s.click("error-action");
      s.click("close");
      await settle();
      const before = s.disconnected;
      s.w.document.body.innerHTML = bodyOf("lichess-start");
      await tick();
      assert.equal(s.disconnected, before, "the ask is still in flight");
      await s.reply({ result });
      assert.equal(launcher(s).state, "ready");
      await s.open();
      assert(!s.element("stale").hidden);
      assert.equal(s.element("stale-reask").textContent, "Queen's move for White");
    } finally { await s.close(); }
  });
  test("While the panel is closed, leaving the page aborts the ask and a page that is not allowed drops ask and answer", async () => {
    // Navigation with the ask in flight.
    let s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("best");
      s.click("close");
      await settle();
      go(s, "lichess-finished");
      await tick();
      assert.equal(s.disconnected, 1);
      assert.deepEqual(launcher(s), idle);
      await s.open();
      assert(s.element("out").hidden);
      // An ask made on the new page is not taken for one from the old page.
      s.click("explain");
      s.w.document.body.append(s.w.document.createElement("i"));
      await sleep(350);
      assert.equal(s.disconnected, 1);
      assert.equal(s.element("out").dataset.state, "thinking");
    } finally { await s.close(); }
    // Navigation with an answer waiting: the launcher stops announcing it, and the answer is kept, marked stale.
    s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("best");
      s.click("close");
      await settle();
      await s.reply({ result });
      assert.equal(launcher(s).state, "ready");
      go(s, "lichess-study");
      await tick();
      assert.deepEqual(launcher(s), idle);
      await s.open();
      assert.equal(s.element("headline").textContent, "Queen plays 3...Be7");
      assert(!s.element("stale").hidden);
    } finally { await s.close(); }
    // The fair-play gate, in flight and with an answer.
    for (const id of ["lichess-in-progress", "lichess-puzzle", "lichess-variant", "lichess-no-board"]) {
      for (const answered of [false, true]) {
        s = await panelFixture("lichess-analysis");
        try {
          await s.open();
          s.click("best");
          s.click("close");
          await settle();
          if (answered) await s.reply({ result });
          const before = s.disconnected;
          go(s, id);
          await tick();
          assert.equal(s.disconnected - before, answered ? 0 : 1, id);
          assert(s.element("launcher").hidden, id);
          assert.deepEqual([launcher(s).state, launcher(s).said], ["", ""], id);
          assert(s.element("out").hidden, id);
          assert.equal(s.element("headline"), null, id + ": the answer is removed");
          assert.equal(s.calls.length, 1, id);
        } finally { await s.close(); }
      }
    }
  });
  test("Review request: one dismissible line under a good answer when getPrefs says askRating, ended for good by the link or the ×", async () => {
    const rate = (s) => { const el = s.element("rate"); return !!el && !el.hidden; };
    const answered = async (options, r = result) => {
      const s = await panelFixture("lichess-analysis", options);
      await s.open();
      s.click("best");
      await s.reply(r.code ? { error: r } : { result: r });
      return s;
    };
    for (const end of ["rate-dismiss", "rate-link"]) {
      const s = await answered({ askRating: true });
      try {
        assert(rate(s));
        assert.equal(s.element("out").querySelectorAll('[data-testid="aq-rate"]').length, 1);
        assert.equal(s.element("rate").previousElementSibling, s.element("result-footer"), "under the answer, last");
        assert.equal(s.element("rate").nextElementSibling, null);
        assert.equal(s.element("rate").querySelector("p").textContent,
          "Finding this useful? A review helps other players find Ask Queen. Review it on the Chrome Web Store (opens in a new tab)");
        const a = s.element("rate-link");
        assert.deepEqual([a.getAttribute("href"), a.target, a.rel], ["https://chromewebstore.google.com/detail/test-extension/reviews", "_blank", "noopener noreferrer"]);
        assert.deepEqual([s.element("rate-dismiss").localName, s.element("rate-dismiss").getAttribute("aria-label")], ["button", "Don't ask again"]);
        assert.doesNotMatch(s.element("rate").textContent, /free|unlock|reward|in return|5[- ]star|five[- ]star/i, "nothing is offered for a review");
        assert.deepEqual(s.sets, [], "showing it writes nothing");
        a.addEventListener("click", (e) => e.preventDefault()); // JSDOM does not open tabs
        s.element(end).focus();
        s.click(end);
        assert(!rate(s), end);
        assert.equal(s.sets.length, 1);
        assert.equal(s.sets[0].ratingSeen, true);
        assert.equal(s.root.activeElement, s.element("out"), "focus stays in the answer");
        // Never again: not under the next answer, and not after the panel is opened again.
        s.click("ask-again");
        await s.reply({ result });
        assert(!rate(s));
        s.click("close");
        await settle();
        await s.open();
        s.click("explain");
        await s.reply({ result: { ...result, fen: F.NC6 } });
        assert.equal(s.element("out").dataset.state, "result");
        assert(!rate(s));
        assert.equal(s.sets.length, 1);
      } finally { await s.close(); }
    }
    // Not shown: before the background says so, under an answer with no clear move or cut off, or under an error.
    for (const [name, options, r] of [["askRating false", { askRating: false }], ["no askRating", {}], ["no clear move", { askRating: true }, { ...result, best: null }],
      ["cut off", { askRating: true }, { ...result, truncated: true }], ["an error", { askRating: true }, { code: "timeout" }]]) {
      const s = await answered(options, r);
      try { assert(!rate(s), name); } finally { await s.close(); }
    }
  });

  // --- 1.1.0: Queen's reply, guess first, the mini board, quota rescue and retries, the glossary ---
  // Explain 3.Bc4 where Queen prefers 3.Bb5, then Queen's reply to 3.Bc4: its move for Black in the position after it.
  const prefers = { ...before, best: { san: "Bb5", uci: "f1b5", source: "structured" } };
  const answer = { ...result, played: null, replyTo: "Bc4", criticalLine: "3...Be7 4.O-O Nf6" };
  const typeGuess = (s, value) => { const input = s.element("guess-input"); input.value = value; input.dispatchEvent(new s.w.Event("input", { bubbles: true })); };
  const center = (view, sq) => { const f = sq.charCodeAt(0) - 97, r = +sq[1]; return view === "b" ? [(7 - f) * 22 + 11, (r - 1) * 22 + 11] : [f * 22 + 11, (8 - r) * 22 + 11]; };
  // The piece drawn on a square of the mini board ("w♚", "b♞"), or null.
  const pieceOn = (s, view, sq) => {
    const [x, y] = center(view, sq), t = [...s.element("board").querySelectorAll("text")].find((t) => +t.getAttribute("x") === x && +t.getAttribute("y") === y);
    return t ? t.getAttribute("class")[1] + t.textContent[0] : null;
  };
  const marked = (s) => [...s.element("board").querySelectorAll(".hi")].map((r) => `${r.getAttribute("x")},${r.getAttribute("y")}`).sort();
  const corner = (view, sq) => center(view, sq).map((v) => v - 11).join();

  test("Reply: the button shows only when Queen prefers another move, and asks through ask() with the Explain message", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("best");
      await s.reply({ result });
      assert.equal(s.element("reply"), null, "Queen's own move: nothing to reply to");
      s.click("explain");
      await s.reply({ result: { ...before, best: { san: "Bc4", uci: "f1c4", source: "structured" } } });
      assert.match(s.element("headline").textContent, /Queen agrees with 3\.Bc4/);
      assert.equal(s.element("reply"), null, "Queen plays the same move");
      s.click("ask-again");
      await s.reply({ result: prefers });
      assert.equal(s.element("headline").textContent, "3.Bc4 was played. Queen prefers 3.Bb5.");
      assert.equal(s.element("reply").textContent, "See Queen's reply to 3.Bc4");
      assert.equal(s.element("reply").compareDocumentPosition(s.element("card")) & 4, 4, "it follows the verdict, above the card");
      s.click("reply");
      const [explain, reply] = s.calls.slice(-2);
      assert.deepEqual(reply, { ...explain, mode: "reply", fresh: false }, "the Explain message, snapshot and all, with mode reply");
      assert.deepEqual([reply.fen, reply.moves, reply.played], [F.START, "e4 e5 Nf3 Nc6", "Bc4"]);
      assert.equal(s.element("out").dataset.state, "thinking");
      assert.match(s.element("status").textContent, /Position after 3\.Bc4, Black to move/);
      await s.reply({ result: answer });
      // The reply card: its title and subline, then Queen's move as the headline, numbered as Black's third move.
      assert.equal(s.element("reply-title").textContent, "Queen's reply to 3.Bc4");
      assert.equal(s.element("context").textContent, "Queen's reply to 3.Bc4What Black plays against it");
      assert.equal(s.element("headline").textContent, "Queen plays 3...Be7");
      assert.equal(s.element("verdict"), null);
      assert.equal(s.element("reply"), null, "a reply has no reply of its own");
      // Ask again repeats the reply ask, afresh.
      s.click("ask-again");
      assert.deepEqual([s.calls.at(-1).mode, s.calls.at(-1).played, s.calls.at(-1).fresh], ["reply", "Bc4", true]);
    } finally { await s.close(); }
  });
  test("Reply: with Queen's note on the played move the button sits in that note; and a mating move offers none", async () => {
    const s = await carded("lichess-analysis", "explain", before, EXPLAIN);
    try {
      assert(s.element("played").contains(s.element("reply")));
      assert.equal(s.element("reply").textContent, "See Queen's reply to 3.Bc4");
    } finally { await s.close(); }
    const mate = await panelFixture("lichess-mate");
    try {
      await mate.open();
      mate.click("explain");
      const { fen, moves, played } = mate.calls[0];
      assert.match(played, /#$/);
      await mate.reply({ result: { ...result, fen: mate.w.AQChess.replay(fen, moves.split(" ")), best: { san: "Nc6", uci: "b8c6", source: "structured" } } });
      assert.match(mate.element("headline").textContent, /was played\. Queen prefers 2\.\.\.Nc6\.$/);
      assert.equal(mate.element("reply"), null, "the game is over after the played move");
    } finally { await mate.close(); }
  });
  test("Reply: a board that moved since the answer sends nothing, and an out-of-date reply starts over from Explain", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("explain");
      await s.reply({ result: prefers });
      const button = s.element("reply");
      s.w.document.body.innerHTML = bodyOf("lichess-start");
      await sleep(350); // the open panel follows the page
      assert(button.disabled, "the reply is switched off with the other actions of an out-of-date answer");
      button.disabled = false;
      button.click();
      assert.equal(s.calls.length, 1, "nothing was sent");
      assert.match(s.element("changed").textContent, /board has moved, so nothing was sent/);
    } finally { await s.close(); }
    const stale = await panelFixture("lichess-analysis");
    try {
      await stale.open();
      stale.click("explain");
      await stale.reply({ result: prefers });
      stale.click("reply");
      await stale.reply({ result: answer });
      stale.w.document.body.innerHTML = bodyOf("lichess-recorded");
      await sleep(350);
      assert(!stale.element("stale").hidden);
      assert.equal(stale.element("stale-reask").textContent, "Would Queen play 3...Nd4?");
    } finally { await stale.close(); }
  });
  test("Reply errors: bad_request and game_over have their own copy and go back to the position", async () => {
    for (const [code, title] of [["bad_request", "Queen can't reply to this move"], ["game_over", "The game is over here"]]) {
      const s = await panelFixture("lichess-analysis");
      try {
        await s.open();
        s.click("explain");
        await s.reply({ result: prefers });
        s.click("reply");
        await s.reply({ error: { code, detail: bg.CODES[code] || "The move to answer isn't legal in that position." } });
        assert.equal(s.element("out").dataset.code, code);
        assert.equal(s.element("error").querySelector("h3").textContent, title);
        if (code === "bad_request") assert.equal(s.element("error").querySelector("p").textContent, "The move doesn't fit the position read from the page, so nothing was sent.");
        assert.equal(s.element("error-action").textContent, "Back to the position");
        s.click("error-action");
        assert(s.element("out").hidden);
      } finally { await s.close(); }
    }
  });

  test("Guess first: a labelled field while Queen thinks about its own move, checked against the legal moves, never sent", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("explain");
      assert.equal(s.element("guess"), null, "Explain already has a move: nothing to guess");
      s.element("best").focus();
      s.click("best");
      const input = s.element("guess-input"), said = s.element("guess-said");
      assert.equal(s.root.activeElement, s.element("best"), "focus stays on the button that was clicked");
      assert.equal(s.root.querySelector(`label[for="${input.id}"]`).textContent, "What would you play?");
      assert.equal(input.getAttribute("aria-describedby"), said.id);
      assert.equal(said.getAttribute("role"), "status");
      assert.equal(said.textContent, "Write it like Nf3, exd5 or O-O. Your guess stays on this device.");
      assert.deepEqual([input.type, input.getAttribute("aria-invalid"), input.autocomplete, input.spellcheck], ["text", "false", "off", false]);
      assert.equal(s.element("guess").tagName, "FORM", "Enter submits without a key listener, which the key guard would never let run");
      assert(!s.element("status").contains(s.element("guess")), "outside the status region, so typing isn't announced as status");
      // Nothing typed, then a move that isn't legal here: a hint, and the field stays.
      s.click("guess-submit");
      assert.equal(said.textContent, "Type a move first, like Nf3.");
      typeGuess(s, "Nf9");
      assert.equal(said.textContent, "Write it like Nf3, exd5 or O-O. Your guess stays on this device.", "typing clears the hint");
      s.click("guess-submit");
      assert.equal(said.textContent, "Nf9 isn't a legal move here. Write it like Nf3, exd5 or O-O.");
      assert.equal(input.getAttribute("aria-invalid"), "true");
      assert.equal(s.root.activeElement, input, "focus goes back to the field it was in");
      // One legal move, typed loosely.
      typeGuess(s, "nf6");
      s.click("guess-submit");
      assert.equal(said.textContent, "You guessed Nf6.");
      assert(input.closest("[hidden]") && !s.element("guess-change").hidden);
      assert.equal(s.root.activeElement, s.element("guess-change"), "focus stays in the panel");
      s.click("guess-change");
      assert(!input.closest("[hidden]") && s.element("guess-change").hidden);
      typeGuess(s, "Be7");
      s.click("guess-submit");
      await s.reply({ result });
      assert.equal(s.element("guess-result").textContent, "You guessed Be7. Queen plays it too.");
      assert.equal(s.element("guess"), null, "the guess is final once the answer is shown");
      assert.equal(s.calls.length, 2);
      assert.doesNotMatch(JSON.stringify([s.calls, s.sets]), /guess|Nf6|Be7/i, "the guess is in no message to the background");
    } finally { await s.close(); }
  });
  test("Guess first: another move, a move left in the field, no guess, an ambiguous move, a reply ask and the Settings switch", async () => {
    const guess = async (typed, { submit = true, options, fixture = "lichess-analysis", r = result } = {}) => {
      const s = await panelFixture(fixture, options);
      await s.open();
      s.click("best");
      if (typed != null && s.element("guess")) { typeGuess(s, typed); if (submit) s.click("guess-submit"); }
      return s;
    };
    let s = await guess("d5");
    try { await s.reply({ result }); assert.equal(s.element("guess-result").textContent, "You guessed d5. Queen plays Be7."); } finally { await s.close(); }
    s = await guess("be7", { submit: false });
    try { await s.reply({ result }); assert.equal(s.element("guess-result").textContent, "You guessed Be7. Queen plays it too.", "one legal move left in the field counts"); } finally { await s.close(); }
    s = await guess("Nf", { submit: false });
    try { await s.reply({ result }); assert.equal(s.element("guess-result"), null, "half a move is no guess"); } finally { await s.close(); }
    s = await guess(null);
    try { await s.reply({ result }); assert.equal(s.element("guess-result"), null); } finally { await s.close(); }
    s = await guess("d5");
    try { await s.reply({ result: { ...result, best: null } }); assert.equal(s.element("guess-result").textContent, "You guessed d5.", "no checked move to compare it with"); } finally { await s.close(); }
    s = await guess("Ne7"); // after 3.Bc4 both black knights can go to e7
    try { assert.equal(s.element("guess-said").textContent, "More than one piece can make that move. Say which, like Nce7 or Nge7."); } finally { await s.close(); }
    s = await guess("Be7", { options: { guessFirst: false } });
    try { assert.equal(s.element("guess"), null, "switched off in Settings"); await s.reply({ result }); assert.equal(s.element("guess-result"), null); } finally { await s.close(); }
    // A reply ask: the guess is for the side that answers the played move.
    s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("explain");
      await s.reply({ result: prefers });
      s.click("reply");
      typeGuess(s, "Nf3");
      s.click("guess-submit");
      assert.match(s.element("guess-said").textContent, /^Nf3 isn't a legal move here/, "it is Black's move after 3.Bc4");
      typeGuess(s, "Nf6");
      s.click("guess-submit");
      await s.reply({ result: answer });
      assert.equal(s.element("guess-result").textContent, "You guessed Nf6. Queen plays Be7.");
    } finally { await s.close(); }
  });

  test("Mini board: the asked position from the side to move, an arrow for Queen's move, and a labelled picture", async () => {
    const s = await carded("lichess-recorded", "best", recording, BEST);
    try {
      const board = s.element("board");
      assert.deepEqual([board.tagName, board.getAttribute("role"), board.getAttribute("viewBox")], ["svg", "img", "0 0 176 176"]);
      assert.equal(board.getAttribute("aria-label"), "Board from White's side: Position after 3...Nd4. An arrow marks Queen's move 4.Nxe5, from f3 to e5.");
      assert.equal(board.querySelectorAll("text").length, 32);
      assert.equal(s.root.querySelector("img, image, use, svg [href], [src]"), null, "no picture files: the pieces are text glyphs");
      assert.deepEqual([pieceOn(s, "w", "e1"), pieceOn(s, "w", "f3"), pieceOn(s, "w", "d4"), pieceOn(s, "w", "e5"), pieceOn(s, "w", "e3")], ["w♚", "w♞", "b♞", "b♟", null]);
      assert.equal(board.querySelectorAll(".arrow").length, 1);
      const [x, y] = center("w", "f3").map((v, i) => v + [-1, -2][i] * 22 / Math.hypot(22, 44) * 8); // 8 along the arrow from the middle of f3
      assert.match(board.querySelector(".arrow").getAttribute("d"), /^M[\d.]+ [\d.]+L/);
      assert(Math.abs(parseFloat(board.querySelector(".arrow").getAttribute("d").slice(1)) - x) < 3 && y > 0, "the arrow starts on f3");
      assert.deepEqual(marked(s), []);
      assert.equal(s.element("board-note").textContent, "The arrow is Queen's move. Point at or tab to a move in the line to see it on the board.");
      assert(s.element("position").contains(s.element("main-line")), "the board sits beside its line");
    } finally { await s.close(); }
  });
  test("Mini board: pointing at or focusing a move of the main line shows the position after it, and leaving goes back", async () => {
    const s = await carded("lichess-recorded", "best", recording, BEST);
    try {
      const plies = [...s.element("line").querySelectorAll("button.ply")], board = s.element("board");
      assert.deepEqual(plies.map((b) => b.textContent), ["Nxe5", "Qf6", "O-O", "Ne6", "d4", "d6"]);
      assert.equal(s.element("line").textContent, "4.Nxe5 Qf6 5.O-O Ne6 6.d4 d6", "the line is still the line, character for character");
      const over = (el, type) => el.dispatchEvent(new s.w.MouseEvent(type));
      over(plies[2], "mouseenter");
      assert.equal(board.getAttribute("aria-label"), "Board from White's side, after 5.O-O, from e1 to g1.");
      assert.deepEqual([pieceOn(s, "w", "g1"), pieceOn(s, "w", "f1"), pieceOn(s, "w", "e1"), pieceOn(s, "w", "e5"), pieceOn(s, "w", "f6")], ["w♚", "w♜", null, "w♞", "b♛"]);
      assert.deepEqual(marked(s), [corner("w", "e1"), corner("w", "g1")].sort());
      assert.equal(board.querySelector(".arrow"), null);
      assert.deepEqual(plies.map((b) => b.classList.contains("on")), [false, false, true, false, false, false]);
      over(plies[2], "mouseleave");
      assert.match(board.getAttribute("aria-label"), /An arrow marks Queen's move 4\.Nxe5/);
      assert.deepEqual([pieceOn(s, "w", "e1"), marked(s).length, board.querySelectorAll(".arrow").length, s.element("line").querySelectorAll(".on").length], ["w♚", 0, 1, 0]);
      // The keyboard: each move is a tab stop. A move under the pointer wins while it is there.
      plies[1].focus();
      assert.equal(board.getAttribute("aria-label"), "Board from White's side, after 4...Qf6, from d8 to f6.");
      over(plies[5], "mouseenter");
      assert.equal(board.getAttribute("aria-label"), "Board from White's side, after 6...d6, from d7 to d6.");
      over(plies[5], "mouseleave");
      assert.equal(board.getAttribute("aria-label"), "Board from White's side, after 4...Qf6, from d8 to f6.");
      plies[1].blur();
      assert.match(board.getAttribute("aria-label"), /An arrow marks/);
    } finally { await s.close(); }
  });
  test("Mini board: Black's view, the mover's view for a reply, a line that stops being legal, and a position that can't be drawn", async () => {
    let s = await carded("lichess-analysis", "best", { ...result, criticalLine: "3...Be7 4.O-O Qxh1 5.d3" }, {});
    try {
      assert.match(s.element("board").getAttribute("aria-label"), /^Board from Black's side: Position after 3\.Bc4\. An arrow marks Queen's move 3\.\.\.Be7, from f8 to e7\.$/);
      assert.deepEqual([pieceOn(s, "b", "e8"), pieceOn(s, "b", "c4"), pieceOn(s, "b", "d1")], ["b♚", "w♝", "w♛"]);
      assert.deepEqual(center("b", "e8"), [77, 165], "Black's king is on the bottom row");
      // 4...Qxh1 can't be played, so it and everything after it are plain text.
      assert.deepEqual([...s.element("line").querySelectorAll("button")].map((b) => b.textContent), ["Be7", "O-O"]);
      assert.equal(s.element("line").textContent, "3...Be7 4.O-O Qxh1 5.d3");
    } finally { await s.close(); }
    s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("explain");
      await s.reply({ result: prefers });
      assert.match(s.element("board").getAttribute("aria-label"), /^Board from White's side: Position before 3\.Bc4\. An arrow marks Queen's move 3\.Bb5, from f1 to b5\.$/);
      s.click("reply");
      await s.reply({ result: answer });
      assert.match(s.element("board").getAttribute("aria-label"), /^Board from White's side: Position after 3\.Bc4\. An arrow marks Queen's move 3\.\.\.Be7, from f8 to e7\.$/, "still from the side that played 3.Bc4");
      assert.equal(pieceOn(s, "w", "c4"), "w♝");
    } finally { await s.close(); }
    s = await carded("lichess-analysis", "best", { ...result, criticalLine: "" }, {});
    try {
      assert.equal(s.element("main-line"), null);
      assert.equal(s.element("board-note").textContent, "The arrow is Queen's move.");
    } finally { await s.close(); }
  });

  test("Quota rescue: the action opens Settings at the token guide, and a saved token re-asks by itself only on a quota error", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      const tell = (m, id = "test-extension") => s.events.runtime(m, { id });
      await s.open();
      s.click("best");
      tell({ type: "tokenSaved" });
      assert.equal(s.calls.length, 1, "thinking: nothing to rescue");
      await s.reply({ error: { code: "quota", detail: "quota" } });
      assert.equal(s.element("error-action").textContent, "Add a free Hugging Face token");
      s.click("error-action");
      assert.deepEqual(s.messages.filter((m) => m.type === "openOptions"), [{ type: "openOptions", hash: "token" }]);
      assert.equal(s.element("error-action").textContent, "Try again", "back from Settings, the same button retries");
      s.click("settings");
      assert.deepEqual(s.messages.filter((m) => m.type === "openOptions").at(-1), { type: "openOptions" }, "the header's Settings opens the page as before");
      tell({ type: "tokenSaved" }, "another-extension");
      assert.equal(s.calls.length, 1, "only this extension's own message counts");
      tell({ type: "tokenSaved" });
      assert.equal(s.calls.length, 2, "asked again");
      assert.deepEqual(s.calls[1], s.calls[0]);
      assert.equal(s.element("out").dataset.state, "thinking");
      assert.match(s.element("status").textContent, /^Token saved\. Asking again…/);
      await s.reply({ result });
      assert.match(s.element("headline").textContent, /Queen plays 3\.\.\.Be7/);
      tell({ type: "tokenSaved" });
      assert.equal(s.calls.length, 2, "an answer is left alone");
      // Any other error is left alone too, and so is a quota error whose board has moved: ask() sends nothing.
      s.click("ask-again");
      await s.reply({ error: { code: "timeout" } });
      tell({ type: "tokenSaved" });
      assert.equal(s.calls.length, 3);
      s.click("error-action");
      await s.reply({ error: { code: "quota" } });
      const sync = s.w.AQ.readPosition;
      s.w.AQ.readPosition = () => ({ ...sync(), snapshotKey: "moved" }); // the click-time read no longer matches
      tell({ type: "tokenSaved" });
      assert.equal(s.calls.length, 4, "the board moved: nothing was sent");
    } finally { await s.close(); }
  });
  test("Asleep: a 30 s countdown with Try now and Cancel, two automatic retries for one ask, then the plain Try again", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      let now = Date.now();
      s.w.Date.now = () => now;
      const pass = async (ms) => { now += ms; s.w.document.dispatchEvent(new s.w.Event("visibilitychange")); await sleep(20); }; // the countdown works the time out afresh
      const asleep = () => s.reply({ error: { code: "asleep", detail: bg.CODES.asleep } });
      await s.open();
      s.click("best");
      typeGuess(s, "d5");
      s.click("guess-submit");
      await asleep();
      assert.equal(s.element("retry").textContent, "Trying again in 30 s");
      assert.equal(s.element("retry").getAttribute("aria-hidden"), "true", "the seconds are not read out");
      assert.equal(s.element("error").textContent, "Queen's server is waking upFree servers sleep when nobody is asking and take a minute or two to start.Ask Queen will try again in 30 seconds.");
      assert.deepEqual([s.element("error-action").textContent, s.element("retry-cancel").textContent], ["Try now", "Cancel"]);
      await pass(12400);
      assert.equal(s.element("retry").textContent, "Trying again in 18 s");
      assert.equal(s.calls.length, 1);
      // Closed, the countdown stops and nothing is sent, even past its end. Reopening retries at once.
      s.click("close");
      await settle();
      await pass(20000);
      assert.equal(s.calls.length, 1, "nothing is sent while the panel is closed");
      await s.open();
      await sleep(20);
      assert.equal(s.calls.length, 2, "first automatic retry");
      assert.deepEqual(s.calls[1], s.calls[0]);
      assert.equal(s.element("guess-said").textContent, "You guessed d5.", "the guess is kept over a retry");
      await asleep();
      assert.equal(s.element("retry").textContent, "Trying again in 30 s");
      s.click("error-action"); // Try now: the second retry, early
      assert.equal(s.calls.length, 3);
      await asleep();
      assert.equal(s.element("retry"), null, "two retries were made for this ask");
      assert.equal(s.element("retry-cancel"), null);
      assert.equal(s.element("error-action").textContent, "Try again");
      await pass(60000);
      assert.equal(s.calls.length, 3, "no third retry by itself");
      // The user's own Try again is a new ask, with its own two retries. Cancel stops the countdown.
      s.click("error-action");
      assert.equal(s.calls.length, 4);
      await asleep();
      assert.equal(s.element("retry").textContent, "Trying again in 30 s");
      s.element("retry-cancel").focus();
      s.click("retry-cancel");
      assert.equal(s.element("retry"), null);
      assert.equal(s.element("retry-cancel"), null);
      assert.equal(s.element("error-action").textContent, "Try again");
      assert.equal(s.root.activeElement, s.element("error-action"), "focus moves to the button that is left");
      await pass(60000);
      assert.equal(s.calls.length, 4, "cancelled: nothing more is sent");
      await s.reply({ result }).catch(() => {});
    } finally { await s.close(); }
  });
  test("Asleep: a pause the server asked for lengthens the countdown, and a moved board ends it", async () => {
    const s = await panelFixture("lichess-analysis");
    try {
      await s.open();
      s.click("best");
      await s.reply({ error: { code: "asleep", retryAfter: 45 } });
      assert.equal(s.element("retry").textContent, "Trying again in 45 s");
      s.w.document.body.innerHTML = bodyOf("lichess-start");
      await sleep(350);
      assert(s.element("out").hidden, "an error about a position that is gone");
      assert.equal(s.calls.length, 1);
    } finally { await s.close(); }
  });

  test("Glossary: about 40 one-sentence terms, moves in plain words, and a splitter that gives any input back unchanged", () => {
    assert(G.TERMS.length >= 38 && G.TERMS.length <= 50, String(G.TERMS.length));
    for (const [words, definition] of G.TERMS) {
      assert.match(definition, /^[A-Z][^.!?]*\.$/, words + ": one plain sentence");
      assert(definition.length <= 110, words);
    }
    for (const [move, words] of [["Nxe5", "knight takes on e5"], ["O-O", "castles kingside"], ["O-O-O", "castles queenside"], ["e8=Q", "pawn promotes to a queen on e8"],
      ["Qh4#", "queen to h4, checkmate"], ["Bb5+", "bishop to b5, with check"], ["exd5", "e-pawn takes on d5"], ["Nbd7", "knight from the b-file to d7"],
      ["R1e2", "rook from rank 1 to e2"], ["Qh4e1", "queen from h4 to e1"], ["dxe8=N+", "d-pawn takes on e8 and promotes to a knight, with check"], ["e4", "pawn to e4"], ["Kxf7", "king takes on f7"]])
      assert.equal(G.san(move), words);
    for (const not of ["", "Nf9", "hello", "e9", "Pe4", "O-O-O-O", null, 5, {}]) assert.equal(G.san(not), "", String(not));
    const marks = (text, seen) => G.split(text, seen).filter((p) => typeof p !== "string").map((p) => p.text);
    const whole = (text) => G.split(text).map((p) => (typeof p === "string" ? p : p.text)).join("");
    assert.deepEqual(G.split("A fork wins after 4...Nxf3+."), ["A ", { text: "fork", tip: "One piece attacks two or more enemy pieces at once.", san: false },
      " wins after 4...", { text: "Nxf3+", tip: "knight takes on f3, with check", san: true }, "."]);
    // Whole words in any case, the longer term first, a hyphen for a space, and never inside another word.
    assert.deepEqual(marks("Forks and a PIN on the half-open file, the open file, a back-rank mate and the discovered check"),
      ["Forks", "PIN", "half-open file", "open file", "back-rank", "mate", "discovered check"]);
    assert.deepEqual(marks("no pinpoint, spin, forklift, checkmates-to-be, tempos-like or centered words"), []);
    // A square is not a move: a bare "d4" counts only after a move number or with a check mark. Decimals never do.
    assert.deepEqual(marks("a pawn duo on d4 and e4, then 5.d4 or 5...d5 and e5+, worth 1.51 or +0.3"), ["d4", "d5", "e5+"]);
    assert.deepEqual(marks("Bb5 exd5 O-O-O e8=Q Qxf7# R1e2, but not B2B, Nf9, e9, Kings or a1"), ["Bb5", "exd5", "O-O-O", "e8=Q", "Qxf7#", "R1e2"]);
    // With a `seen` set, each term and each move is marked once, across calls.
    const seen = new Set();
    assert.deepEqual(marks("A fork, then forks again. Nxe5 and Nxe5.", seen), ["fork", "Nxe5"]);
    assert.deepEqual(marks("fork Nxe5 pin Nxe4", seen), ["pin", "Nxe4"]);
    // Any input: never throws, and the pieces always join back into the text.
    for (const odd of [undefined, null, 0, {}, [], "", "\u0000<script>alert(1)</script>", "<b>fork</b> <img src=x onerror=alert(1)>", "𝔣𝔬𝔯𝔨 ♛ fork", "Nxe5".repeat(5000),
      "(?:fork", "fork\nfork\r\npin", "a".repeat(100000) + " pin", "fork ".repeat(20000), "\uD800 pin \uDFFF", "__proto__ constructor toString"]) {
      const parts = G.split(odd);
      assert.equal(whole(odd), typeof odd === "string" ? odd : "");
      for (const p of parts) assert(typeof p === "string" || (Object.keys(p).join() === "text,tip,san" && typeof p.tip === "string" && p.tip.length > 0));
    }
    assert.equal(G.split("<b>fork</b>")[1].text, "fork");
    assert.doesNotMatch(read("content/glossary.js"), /document|createElement|chrome\.|fetch\(/, "the glossary touches no page and no network");
  });
  test("Glossary in the panel: terms and moves in the card and the full answer are marked once, described in plain words, and still text", async () => {
    const s = await carded("lichess-recorded", "best", recording, BEST);
    try {
      const terms = (name) => [...s.element(name).querySelectorAll(".term")].map((el) => [el.textContent, el.getAttribute("aria-description")]);
      assert.deepEqual(terms("why"), [["material", "The pieces and pawns each side has, counted by their usual values."],
        ["space advantage", "More room for your pieces, usually because your pawns are further up the board."]]);
      assert.deepEqual(terms("idea").map(([t]) => t), ["Castle"]);
      assert.deepEqual(terms("others"), [["Nxf3+", "knight takes on f3, with check"], ["bishop pair", "Having both bishops when the opponent doesn't, which usually helps in open positions."]],
        "the second 4...Nxf3+ and the second space advantage are not marked again");
      assert.deepEqual(texts(s.element("why"), "ul > li"), BEST.card.why, "the text is unchanged");
      assert.deepEqual(texts(s.element("others"), ".mv"), ["4.O-O", "4.c3"], "the move labels are not prose");
      // Queen's full answer has its own first mentions.
      const full = [...s.element("full").querySelectorAll(".term")];
      assert(full.length > 3 && full.some((el) => s.element("analysis").contains(el)));
      assert.equal(new Set(full.map((el) => el.getAttribute("aria-description"))).size, full.filter((el) => !G.san(el.textContent)).length + new Set(full.filter((el) => G.san(el.textContent)).map((el) => el.textContent)).size);
      for (const el of s.root.querySelectorAll(".term")) assert(isTerm(el) && !el.title, el.textContent);
      assert.equal(s.element("headline").querySelector(".term"), null);
      // One tooltip, for the pointer and for keyboard focus. Screen readers get the description from the mark itself.
      const tip = s.element("tip"), [material, , castle] = s.element("card").querySelectorAll(".term"), move = s.element("others").querySelector(".term");
      assert.deepEqual([tip.hidden, tip.getAttribute("aria-hidden")], [true, "true"]);
      material.focus();
      assert.deepEqual([tip.hidden, tip.textContent], [false, "The pieces and pawns each side has, counted by their usual values."]);
      move.dispatchEvent(new s.w.MouseEvent("mouseover", { bubbles: true }));
      assert.equal(tip.textContent, "Nxf3+: knight takes on f3, with check");
      move.dispatchEvent(new s.w.MouseEvent("mouseout", { bubbles: true }));
      assert.equal(tip.textContent, "The pieces and pawns each side has, counted by their usual values.", "back to the term that has focus");
      material.blur();
      assert(tip.hidden);
      castle.dispatchEvent(new s.w.MouseEvent("mouseover", { bubbles: true }));
      assert(!tip.hidden);
      castle.dispatchEvent(new s.w.MouseEvent("mouseout", { bubbles: true, relatedTarget: tip }));
      assert(!tip.hidden, "it stays while the pointer is on it");
      tip.dispatchEvent(new s.w.MouseEvent("mouseleave"));
      assert(tip.hidden);
      material.focus();
      s.click("ask-again");
      assert(tip.hidden, "gone with the answer it belonged to");
    } finally { await s.close(); }
    const off = await carded("lichess-recorded", "best", recording, BEST, { glossary: false });
    try {
      assert.equal(off.root.querySelector(".term"), null, "switched off in Settings");
      assert.deepEqual(texts(off.element("why"), "ul > li"), BEST.card.why);
      assert.match(off.element("analysis").textContent, /^The root position is a sharp/);
    } finally { await off.close(); }
  });
  test("Glossary in the panel: hostile text around a term stays text, in the card and in the full answer", async () => {
    const evil = "<img src=x onerror=window.aqExecuted=1> fork <b>pin</b> after 4...Nxf3+ [x](javascript:1)";
    const s = await carded("lichess-recorded", "best", (s) => ({ ...recording(s), analysis: evil + "\n\n" + F.XSS.join("\n\n") }),
      { ...BEST, card: { ...BEST.card, why: [evil], idea: evil } });
    try {
      assert.equal(s.element("why").querySelector("li").textContent, evil);
      assert.deepEqual(texts(s.element("why"), ".term"), ["fork", "pin", "Nxf3+"]);
      for (const el of s.element("card").querySelectorAll(".term")) assert(isTerm(el));
      assertSafeAnalysis(s.element("analysis"));
      assert.equal(s.root.querySelector("img, script, a[href^=javascript], [onerror]"), null);
      assert.equal(s.w.aqExecuted, undefined);
    } finally { await s.close(); }
  });
}

module.exports = { runPanelTests, panelFixture, logicStubs, assertSafeAnalysis, CARDS: { BEST, RULES, EXPLAIN } };
