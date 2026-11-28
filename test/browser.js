const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = "1";
const { chromium } = require("playwright");
const { createMock, HOSTS } = require("./mock");
const { selectors, uiFor } = require("./ui");
const { SITES, XSS, START, OPENING, NC6, RECORDED_FEN, RECORDED_MOVES } = require("./fixtures");
const { CARDS, logicStubs } = require("./panel");
const background = require("../background.js");

// TEMPORARY, until the 1.1 logic lands (docs/review/contract-1.1.md): which parts of it this checkout has. Where a
// part is missing, the suite installs a stand-in in test setup only, never in shipped code:
//   chess  AQChess.line, legalMoves and matchGuess: logicStubs() (test/panel.js) in the content scripts' world
//   reply  the worker's reply ask: replyShim() below sends the best-move ask the contract says the worker makes
//   token  the worker's { type: "tokenSaved" } message: the test sends it from the worker by hand
//   prefs  getPrefs.guessFirst and glossary: the two "switched off" checks are skipped, and say so
const LOGIC = {
  chess: typeof globalThis.AQChess?.line === "function",
  reply: background.validAsk({ type: "ask", mode: "reply", fen: START, moves: "", played: "e4",
    snapshot: { placement: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR", side: "b" }, fresh: false }) === true,
  token: /tokenSaved/.test(fs.readFileSync(path.join(__dirname, "..", "background.js"), "utf8")),
  prefs: /guessFirst/.test(fs.readFileSync(path.join(__dirname, "..", "background.js"), "utf8")),
};
// The reply ask as the contract defines it: Queen's best move in the position after `played`, with the history
// moves + [played], and the result marked replyTo.
function replyShim() {
  const connect = chrome.runtime.connect.bind(chrome.runtime);
  chrome.runtime.connect = (info) => {
    const port = connect(info);
    let played = null;
    return { onDisconnect: port.onDisconnect, disconnect: () => port.disconnect(),
      onMessage: { addListener: (cb) => port.onMessage.addListener((m) => cb(played && m.result ? { ...m, result: { ...m.result, replyTo: played } } : m)) },
      postMessage: (m) => {
        if (m?.mode === "reply") { played = m.played; m = { ...m, mode: "best", moves: (m.moves ? m.moves + " " : "") + m.played, played: null }; }
        port.postMessage(m);
      } };
  };
  return true;
}
const { fakeLanguageModel, BONY_REPLY, bony } = require("./format");

const WAIT = 7000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, timeout = WAIT) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await sleep(20);
  }
  throw new Error("Condition was not reached within " + timeout + " ms");
}

function browserPath() {
  if (fs.existsSync(chromium.executablePath())) return undefined;
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH !== "0" && process.env.PLAYWRIGHT_BROWSERS_PATH ||
    path.join(os.homedir(), process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright");
  if (!fs.existsSync(cache)) throw new Error("Playwright Chromium is missing");
  const installs = fs.readdirSync(cache).filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => +b.split("-")[1] - +a.split("-")[1]);
  for (const install of installs) {
    const dir = path.join(cache, install);
    const binary = fs.readdirSync(dir, { recursive: true }).find((f) => {
      const name = path.basename(f);
      if (!["chrome", "chrome.exe", "Google Chrome for Testing", "Chromium"].includes(name)) return false;
      return fs.statSync(path.join(dir, f)).isFile();
    });
    if (binary) return path.join(dir, binary);
  }
  throw new Error("No Playwright Chromium executable in " + cache);
}
function launch(dir, extension, args = []) {
  const executablePath = browserPath();
  return chromium.launchPersistentContext(dir, {
    ...(executablePath ? { executablePath } : { channel: "chromium" }), headless: true,
    viewport: { width: 1280, height: 800 }, timeout: 15000, ignoreHTTPSErrors: true,
    ignoreDefaultArgs: ["--disable-extensions", "--disable-background-timer-throttling"],
    args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension, ...args],
  });
}
const worker = (ctx) => ctx.serviceWorkers()[0] || ctx.waitForEvent("serviceworker", { timeout: WAIT });

async function launchedSmoke(extension, temp) {
  const ctx = await launch(path.join(temp, "zip-profile"), extension);
  try {
    const sw = await worker(ctx);
    const manifest = await sw.evaluate(() => chrome.runtime.getManifest());
    assert.equal(manifest.version, "1.1.0");
    assert.equal(await sw.evaluate(() => chrome.i18n.getMessage("extName")), "Ask Queen", "the zip's _locales/en loads");
    const page = await ctx.newPage();
    await page.goto(new URL("options.html", sw.url()).href);
    assert.match(await page.title(), /Ask Queen/i);
  } finally { await ctx.close(); }
}

// Evaluates in the content scripts' isolated world: a function (with an optional argument), or an expression string.
async function isolated(page, cb, arg) {
  const session = await page.context().newCDPSession(page);
  const ids = [];
  session.on("Runtime.executionContextCreated", ({ context }) => {
    if (context.auxData?.type === "isolated") ids.push(context.id);
  });
  await session.send("Runtime.enable");
  try {
    let contextId;
    await until(async () => {
      for (const id of ids) {
        const result = await session.send("Runtime.evaluate", { contextId: id, returnByValue: true,
          expression: "typeof AQ !== 'undefined' && !!globalThis.chrome?.runtime?.id" }).catch(() => null);
        if (result?.result.value) { contextId = id; return true; }
      }
      return false;
    });
    const { result, exceptionDetails } = await session.send("Runtime.evaluate", { contextId,
      expression: typeof cb === "string" ? cb : "(" + cb.toString() + ")(" + JSON.stringify(arg ?? null) + ")",
      awaitPromise: true, returnByValue: true });
    assert(!exceptionDetails, exceptionDetails?.exception?.description);
    return result.value;
  } finally { await session.detach(); }
}

async function navigate(page, id) {
  const fixture = SITES[id];
  await page.evaluate(({ url, html, id }) => {
    const target = new DOMParser().parseFromString(html, "text/html");
    history.pushState({}, "", url);
    document.body.replaceChildren(...Array.from(target.body.children));
    document.documentElement.dataset.fixture = id;
  }, { url: fixture.url, html: fixture.html, id });
  assert.equal(await page.locator("html").getAttribute("data-fixture"), id);
}

// axe reaches into the open shadow root through fromShadowDom (a plain nested array would mean iframes).
const axeTarget = (sel) => ({ include: [{ fromShadowDom: [selectors.host, sel] }] });
const seriousOrCritical = (result) => result.violations.filter((v) => ["serious", "critical"].includes(v.impact))
  .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }));

async function withAxe(page, cb, arg) {
  // Evaluated over CDP, so the options page's CSP (script-src 'self') does not block it.
  if (!await page.evaluate(() => !!window.axe)) await page.evaluate(fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8"));
  return page.evaluate(cb, arg);
}

async function axeProof(page) {
  const result = await withAxe(page, async ({ panel, host, close }) => {
    const r = document.querySelector(host).shadowRoot;
    const dialog = r.querySelector(panel);
    const control = dialog.querySelector(close);
    const unnamed = document.createElement("button");
    unnamed.id = "aq-axe-unnamed";
    control.id = "aq-axe-known";
    dialog.append(unnamed);
    try {
      return await axe.run({ include: [{ fromShadowDom: [host, panel] }] }, { runOnly: ["button-name"] });
    } finally {
      unnamed.remove();
      control.removeAttribute("id");
    }
  }, { panel: selectors.panel, host: selectors.host, close: selectors.close });
  const lists = (nodes, id) => nodes.some((node) => (JSON.stringify(node.target) + node.html).includes(id));
  assert(result.passes.some((r) => r.id === "button-name" && lists(r.nodes, "aq-axe-known")), "axe sees known shadow control");
  assert(result.violations.some((r) => r.id === "button-name" && lists(r.nodes, "aq-axe-unnamed")),
    "axe detects deliberately unnamed shadow control");
}

async function runBrowser(extension, temp, out, test, packaged) {
  const aes = [], outside = [], uncaught = [];
  const mock = await createMock(temp);
  let ctx;
  try {
    ctx = await launch(path.join(temp, "e2e-profile"), extension, mock.args);
    ctx.setDefaultTimeout(WAIT);
    await ctx.route("**/*", async (route) => {
      const req = route.request(), url = new URL(req.url());
      if (HOSTS.has(url.hostname)) return route.continue();
      if (url.protocol === "chrome-extension:") return route.continue();
      const id = url.searchParams.get("aqFixture");
      url.searchParams.delete("aqFixture");
      if (id && SITES[id]?.url === url.href && req.resourceType() === "document") {
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: SITES[id].html });
      }
      if (req.resourceType() !== "favicon" && url.pathname !== "/favicon.ico") outside.push(req.url());
      return route.abort();
    });
    const sw = await worker(ctx);
    const browser = ctx.browser();
    await test("Chromium major equals the manifest minimum_chrome_version", async () => {
      const actual = browser?.version() || await sw.evaluate(() => navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1]);
      const { minimum_chrome_version: minimum } = require("../manifest.json");
      assert.equal(actual.split(".")[0], minimum, actual);
    });

    let id = 0;
    async function setup(plan = "ok", settings = {}) {
      mock.setPlan(plan);
      const running = await worker(ctx);
      await running.evaluate(({ sequence, settings }) => chrome.storage.local.set({
        primary: "boneyland", firstUseSeen: true, token: "", tokenFor: [`https://cache-${sequence}.hf.space`],
        dock: "right", ratingSeen: true, ...settings, // ratingSeen: no review request unless a test asks for one
      }), { sequence: ++id, settings });
      return { since: mock.calls.length };
    }
    async function withPage(id, fn, options = {}) {
      const page = await ctx.newPage();
      page.on("pageerror", (err) => uncaught.push({ id, message: err.message }));
      try {
        if (options.viewport) await page.setViewportSize(options.viewport);
        if (options.instrument) await page.addInitScript(options.instrument);
        const url = new URL(SITES[id].url);
        url.searchParams.set("aqFixture", id);
        await page.goto(url.href, { waitUntil: "domcontentloaded" });
        assert.equal(await page.locator("html").getAttribute("data-fixture"), id);
        const ui = uiFor(page);
        await ui("host").waitFor({ state: "attached" });
        if (!LOGIC.chess) await isolated(page, "(" + logicStubs + ")()"); // temporary stand-ins, see LOGIC
        if (!LOGIC.reply) await isolated(page, "(" + replyShim + ")()");
        return await fn(page, ui);
      } finally { await page.close(); }
    }
    const posts = (since) => mock.calls.slice(since).filter((r) => r.method === "POST");
    const get = (since, server = "boneyland") => mock.calls.slice(since).find((r) => r.method === "GET" && r.server === server);
    const output = (ui, state, timeout) => until(async () => await ui("out").isVisible() &&
      await ui("out").getAttribute("data-state") === state, timeout);
    const code = async (ui, expected, timeout) => {
      await output(ui, "error", timeout);
      assert.equal(await ui("out").getAttribute("data-code"), expected);
      assert.equal(await ui("error").getAttribute("role"), "alert");
      assert.equal(await ui("error-details").getAttribute("open"), null);
      assert(await ui("error-action").isVisible());
    };

    async function shot(page, name) {
      await page.screenshot({ path: path.join(out, name + ".png"), animations: "disabled" });
      const ui = uiFor(page);
      const target = await ui("panel").isVisible() ? selectors.panel : await ui("launcher").isVisible() ? selectors.launcher : null;
      if (target) {
        try {
          // axe leaves colour contrast "incomplete" for a shadow host on <html>, so the scan runs with it in <body>.
          const result = await withAxe(page, async ({ context, host }) => {
            const el = document.querySelector(host);
            document.body.append(el);
            try { return await axe.run(context); } finally { document.documentElement.append(el); }
          }, { context: axeTarget(target), host: selectors.host });
          const failures = seriousOrCritical(result);
          if (failures.length) aes.push({ state: name, failures });
        } catch (err) { aes.push({ state: name, error: err.message.split("\n")[0] }); }
      }
    }

    // The real AQ.tidy(), `ms` late: time to close the panel while the ask is still in flight.
    const slowTidy = (page, ms) => isolated(page, (ms) => {
      const tidy = AQ.tidy;
      AQ.tidy = async (r) => { await new Promise((done) => setTimeout(done, ms)); return tidy(r); };
      return true;
    }, ms);
    async function clickAsk(ui, e) {
      if (e.choose) {
        assert(await ui("best").isDisabled());
        await ui("side-" + e.choose.toLowerCase()).click();
      }
      const button = ui(e.explain ? "explain" : "best");
      assert.match(await button.textContent(), e.explain ? /^Would Queen play .+\?$/ : /^Queen's move for (White|Black)$/);
      if (e.explain) assert.equal(await button.textContent(), `Would Queen play ${e.explain}?`);
      await button.click();
    }

    await test("First-use notice and only an explicit click sends a request", async () => {
      const { since } = await setup("ok", { firstUseSeen: false });
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").waitFor();
        await shot(page, "launcher-idle");
        await ui("launcher").click();
        await ui("notice").waitFor();
        assert.match(await ui("notice").textContent(), /community servers/i);
        await shot(page, "first-use");
        await ui("notice-ok").click();
        assert(await ui("explain").isVisible());
        assert.equal(posts(since).length, 0);
        assert.deepEqual(await ui("ask").locator(".row .btn").allTextContents(), ["Would Queen play 3.Bc4?", "Queen's move for Black"]);
        assert.equal(await ui("expect").textContent(), "Queen always explains its own move. It comments on Bc4 only if it considered it.");
        await shot(page, "ask-move");
        await test("axe reaches named and deliberately unnamed controls in the panel shadow root", () => axeProof(page));
      });
    });

    const stateFor = {
      "lichess-no-board": "no-board", "lichess-in-progress": "direct-in-progress",
      "lichess-variant": "direct-variant", "lichess-puzzle": "direct-puzzle",
      "lichess-start": "ask-start", "lichess-board-side": "ask-side-detected", "lichess-board-unknown": "ask-side-unknown",
      "lichess-disagree": "ask-disagree", "lichess-impossible": "ask-unreadable", "lichess-mate": "ask-game-over",
    };
    for (const [id, { expect: e }] of Object.entries(SITES)) {
      await test("Browser fixture " + id, async () => {
        const { since } = await setup();
        await withPage(id, async (page, ui) => {
          if (e.gate || e.noBoard) {
            await sleep(300);
            assert.equal(await ui("launcher").isVisible(), false);
            assert.equal(await ui("panel").isVisible(), false);
          } else {
            await ui("launcher").click();
            if (e.unreadable) assert.match(await ui("ask").textContent(), e.moving ? /Can't read this board|moving/i : /Can't read this board/i);
            if (e.disagree) assert.match(await ui("disagree").textContent(), /disagree/i);
            if (e.mate) {
              assert.match(await ui("game-over").textContent(), /game is over here/i);
              assert.equal(await ui("best").count(), 0);
              assert(await ui("explain").isVisible());
            }
            if (e.choose) assert(await ui("best").isDisabled());
          }
          if (stateFor[id]) await shot(page, stateFor[id]);
          if (e.fen) {
            await clickAsk(ui, e);
            await output(ui, "result");
            assert.deepEqual(posts(since).map((r) => r.body.data.slice(0, 2)), [[e.fen, e.moves]]);
            if (id === "lichess-recorded") {
              assert.match(await ui("headline").textContent(), /4\.Nxe5/);
              assert.equal((await ui("eval").textContent()).trim().replace(/^Evaluation:?\s*/i, ""),
                "White is better by approximately 1.51 pawns, retaining the extra pawn and a modest space advantage after the best play.");
              assert.match(await ui("line").textContent(), /4\.Nxe5 Qf6 5\.O-O Ne6 6\.d4 d6/);
              await shot(page, "result-evaluation");
            }
          } else {
            await sleep(200);
            assert.equal(posts(since).length, 0);
          }
        });
      });
    }

    for (const [id, state, expected] of [
      ["lichess-in-progress", "navigated-in-progress", /available after the game ends/i],
      ["chesscom-960", "navigated-variant", /only knows standard chess/i],
      ["lichess-puzzle", "navigated-puzzle", /isn't available on puzzles/i],
      ...["live-tab-review", "daily-tab-review", "live-review", "analysis-daily", "analysis-live"].map((id) =>
        ["chesscom-" + id, "navigated-chesscom-" + id, /available after the game ends/i]),
    ]) {
      await test("Open panel navigation gate " + id, async () => {
        const { since } = await setup();
        await withPage(id.startsWith("lichess") ? "lichess-analysis" : "chesscom-review", async (page, ui) => {
          await ui("launcher").click();
          await navigate(page, id);
          await ui("gate").waitFor();
          assert.match(await ui("gate").textContent(), expected);
          assert(!await ui("out").isVisible());
          assert(!await ui("best").isVisible());
          // One Close: the header's (GPT round 5).
          assert.deepEqual(await ui("panel").locator("button:visible").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") || b.textContent)), ["Close"]);
          await shot(page, state);
          assert.equal(posts(since).length, 0);
        });
      });
    }

    const resultPlans = [
      ["ok", "explain", "result-disagree", /was played.*prefers/],
      ["agree", "explain", "result-agree", /agrees with 3\.Bc4/],
      ["critical_line", "best", "result-best", /Queen plays 3\.\.\.Be7/],
      ["prose", "best", "result-from-text", /Queen plays 3\.\.\.Be7/],
      ["unclear", "best", "result-no-clear-move", /didn't name a clear move/],
      ["truncated", "best", "result-truncated", /didn't name a clear move/],
      ["promising", "best", "result-promising", /didn't name a clear move/],
    ];
    for (const [plan, ask, name, title] of resultPlans) {
      await test("Browser " + name, async () => {
        const { since } = await setup(plan);
        await withPage("lichess-analysis", async (page, ui) => {
          await ui("launcher").click();
          await ui(ask).click();
          await output(ui, "result");
          assert.match(await ui("headline").textContent(), title);
          if (plan === "prose") assert(await ui("from-text").isVisible());
          if (plan === "promising") {
            assert.match(await ui("suggestion").textContent(), /3\.\.\.Be7 \(unverified\)/);
            assert.equal(await ui("verdict").count(), 0);
            assert.doesNotMatch(await ui("out").textContent(), /\bd5\b.*Queen|Queen plays/);
          }
          if (plan === "truncated") {
            assert.match(await ui("suggestion").textContent(), /3\.\.\.Be7 \(unverified\)/);
            for (const id of ["verdict", "eval", "line"]) assert.equal(await ui(id).count(), 0);
            assert(await ui("truncated").isVisible());
          }
          const expectedMoves = ask === "explain" ? OPENING.slice(0, -1) : OPENING;
          assert.deepEqual(posts(since)[0]?.body.data.slice(0, 2), [START, expectedMoves.join(" ")]);
          await shot(page, name);
          if (plan === "truncated") {
            await ui("other-server").click();
            await output(ui, "result");
            assert.equal(posts(since)[1]?.server, "hugging-apps");
            assert.notEqual(posts(since)[0]?.body.data[4], posts(since)[1]?.body.data[4]);
          }
        });
      });
    }

    await test("Browser cache replay and stale result after a cursor change", async () => {
      const { since } = await setup();
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        await output(ui, "result");
        await ui("best").click();
        await output(ui, "result");
        assert.match(await ui("result-footer").textContent(), /saved answer/);
        assert.equal(posts(since).length, 1);
        await shot(page, "result-cached");
        await navigate(page, "lichess-start");
        await ui("stale").waitFor();
        assert.match(await ui("stale").textContent(), /board has moved/i);
        await shot(page, "result-stale");
        // Result order: the analysed position, then the headline, then the stale note and its one action.
        assert.deepEqual(await ui("out").evaluate((out) => ["aq-context", "aq-headline", "aq-stale"].map((id) =>
          [...out.querySelectorAll("[data-testid]")].findIndex((el) => el.dataset.testid === id))
          .every((at, i, all) => at >= 0 && (!i || at > all[i - 1]))), true);
        await ui("stale-reask").click();
        await output(ui, "result");
        assert.deepEqual(posts(since)[1]?.body.data.slice(0, 2), [START, ""]);
      });
    });

    await test("Browser stale Best result whose new position only allows Explain re-asks with Explain", async () => {
      const { since } = await setup();
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        await output(ui, "result");
        await navigate(page, "lichess-mate");
        await ui("stale").waitFor();
        assert.equal(await ui("stale-reask").textContent(), "Would Queen play 2...Qh4#?");
        await ui("stale-reask").click();
        await output(ui, "result");
        assert.deepEqual(posts(since)[1]?.body.data.slice(0, 2), [START, "f3 e5 g4"]);
        await shot(page, "result-stale-explain");
      });
    });

    await test("Browser board-fallback result: no move number in the headline, critical line numbered from the asked position (round 5)", async () => {
      const { since } = await setup("board-line");
      await withPage("lichess-board-side", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        await output(ui, "result");
        assert.equal(posts(since)[0].body.data[0], SITES["lichess-board-side"].expect.fen); // placeholder clocks "0 1"
        assert.equal(await ui("headline").textContent(), "Queen plays e5");
        assert.equal(await ui("line").textContent(), "1...e5 2.Nf3 Nc6");
        assert.equal(await ui("line-note").textContent(), "Numbered from this position");
        await shot(page, "result-board-line");
      });
    });

    await test("Browser result goes stale while the board animates and offers the re-ask within 300 ms of it settling (GPT round 5)", async () => {
      const { since } = await setup();
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        await output(ui, "result");
        assert(await ui("ask-again").isEnabled());
        await navigate(page, "lichess-animation"); // another position, its piece still in flight
        await sleep(300);
        assert(await ui("stale").isVisible(), "stale while the board moves");
        assert(await ui("ask-again").isDisabled());
        assert(!await ui("stale-reask").isVisible(), "nothing to ask mid-move");
        // Land on a new position and time, inside the page, how long the re-ask takes to appear.
        const took = await page.evaluate(({ html, host, reask }) => new Promise((resolve) => {
          document.body.replaceChildren(...new DOMParser().parseFromString(html, "text/html").body.children);
          const t0 = performance.now(), button = document.querySelector(host).shadowRoot.querySelector(reask);
          const look = () => (!button.hidden || performance.now() - t0 > 2000 ? resolve(performance.now() - t0) : setTimeout(look, 5));
          look();
        }), { html: SITES["lichess-start"].html, host: selectors.host, reask: selectors["stale-reask"] });
        assert(took <= 300, "re-ask after " + Math.round(took) + " ms");
        assert.equal(await ui("stale-reask").textContent(), "Queen's move for White");
        assert(await ui("ask-again").isDisabled());
        await shot(page, "result-stale-settled");
        await ui("stale-reask").click();
        await output(ui, "result");
        assert.deepEqual(posts(since).map((r) => r.body.data.slice(0, 2)), [[START, OPENING.join(" ")], [START, ""]]);
      });
    });

    await test("Browser Alt+Q command message opens the panel, and the shortcut is shown", async () => {
      await setup();
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").waitFor();
        await page.bringToFront();
        // The command handler's own call, made from the worker the way onCommand makes it.
        await (await worker(ctx)).evaluate(async () => {
          const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          await chrome.tabs.sendMessage(tab.id, { type: "openPanel" });
        });
        await ui("panel").waitFor();
        // The real binding from getPrefs, in the platform's notation (⌥Q on macOS).
        assert.match(await ui("shortcut").textContent(), process.platform === "darwin" ? /⌥Q/ : /Alt\+Q/);
      });
    });

    await test("Browser staggered SPA move to /analysis that keeps the live board and running clock stays gated", async () => {
      const { since } = await setup();
      await withPage("chesscom-in-progress", async (page, ui) => {
        await sleep(1500);
        assert.equal(await ui("launcher").isVisible(), false);
        // Step 1: only the route changes; the live board and its clock stay mounted.
        await page.evaluate(() => history.pushState({}, "", "/analysis"));
        await sleep(2500);
        assert.equal(await ui("launcher").isVisible(), false, "route changed, live board kept");
        // Step 2: a click (which marks the gate for a recompute) still finds the running clock.
        await page.mouse.click(5, 5);
        await sleep(1500);
        assert.equal(await ui("launcher").isVisible(), false, "after a click");
        assert.equal(posts(since).length, 0);
      });
    });

    await test("Browser SPA move to /analysis that keeps a daily game board stays closed; a new board opens (GPT round 5)", async () => {
      const { since } = await setup();
      await withPage("chesscom-daily", async (page, ui) => {
        await sleep(1500);
        assert.equal(await ui("launcher").isVisible(), false);
        // A daily game has no running clock: only the board element tells it apart from a standalone analysis board.
        await page.evaluate(() => history.pushState({}, "", "/analysis"));
        await sleep(2500);
        assert.equal(await ui("launcher").isVisible(), false, "route changed, daily board kept");
        await page.mouse.click(5, 5);
        await sleep(1500);
        assert.equal(await ui("launcher").isVisible(), false, "after a click");
        assert.equal(posts(since).length, 0);
        // Positive control: the standalone analysis page with its own new board opens and asks.
        await navigate(page, "chesscom-analysis");
        await ui("launcher").click();
        await ui("best").click();
        await output(ui, "result");
        assert.equal(posts(since).length, 1);
      });
    });

    await test("Browser closed launcher ticks make no layout reads, also across a URL change", async () => {
      await setup();
      await withPage("chesscom-analysis", async (page, ui) => {
        await ui("launcher").waitFor();
        await isolated(page, () => {
          globalThis.aqLayoutReads = 0;
          for (const name of ["getBoundingClientRect", "getClientRects"]) {
            const original = Element.prototype[name];
            Element.prototype[name] = function (...args) { globalThis.aqLayoutReads++; return original.apply(this, args); };
          }
          for (const name of ["offsetWidth", "offsetHeight", "clientWidth", "clientHeight"]) {
            const owner = name.startsWith("offset") ? HTMLElement.prototype : Element.prototype;
            const desc = Object.getOwnPropertyDescriptor(owner, name);
            Object.defineProperty(owner, name, { ...desc, get() { globalThis.aqLayoutReads++; return desc.get.call(this); } });
          }
          return true;
        });
        await sleep(2500); // quiet ticks
        await page.evaluate(() => history.pushState({}, "", "/analysis?tab=analysis"));
        await sleep(2500); // the gate recomputes and the launcher is confirmed
        assert(await ui("launcher").isVisible());
        assert.equal(await isolated(page, () => globalThis.aqLayoutReads), 0);
      });
    });

    await test("Browser closed-panel idle cost stays under 1 ms per second", async () => {
      await setup();
      await withPage("chesscom-live-markup", async (page, ui) => {
        await ui("launcher").waitFor();
        const cdp = await ctx.newCDPSession(page);
        await cdp.send("Performance.enable");
        const script = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "ScriptDuration").value;
        const before = await script(), seconds = 10;
        await sleep(seconds * 1000);
        const perSecond = (await script() - before) * 1000 / seconds;
        const gate = await isolated(page, () => {
          const t0 = performance.now();
          for (let i = 0; i < 1000; i++) AQ.gate();
          return (performance.now() - t0) / 1000;
        });
        const result = { page: "chesscom-live-markup", seconds, scriptMsPerSecond: +perSecond.toFixed(3), gateCallMs: +gate.toFixed(4) };
        fs.writeFileSync(path.join(out, "perf.json"), JSON.stringify(result, null, 2) + "\n");
        await cdp.detach();
        assert(perSecond < 1, JSON.stringify(result));
      });
    });

    // --- Post-round-5 fixes, logic ---
    await test("Browser result row rendered 500 ms after load shows the launcher with no input (Fable round 5)", async () => {
      const { since } = await setup();
      await withPage("chesscom-daily", async (page, ui) => {
        await page.waitForFunction(() => window.aqAppendedAt > 0);
        // The closed panel had already read the in-progress gate (and cached it) when the row arrived.
        assert.equal(await page.evaluate(() => window.aqLauncherBefore), true, "launcher hidden before the result");
        await ui("launcher").waitFor({ timeout: 2000 }); // within the normal one-second tick
        assert.equal(await page.evaluate(() => window.aqInputs), 0, "no click or key press");
        assert.equal(posts(since).length, 0);
      }, { instrument: () => {
        window.aqInputs = 0;
        for (const type of ["pointerdown", "keydown"]) addEventListener(type, () => window.aqInputs++, true);
        // The finished page hydrates late: the result row arrives 500 ms after load.
        addEventListener("load", () => setTimeout(() => {
          window.aqLauncherBefore = document.querySelector('[data-testid="aq-host"]')?.shadowRoot
            ?.querySelector('[data-testid="aq-launcher"]')?.hidden;
          document.querySelector("wc-simple-move-list").insertAdjacentHTML("beforeend", '<div class="game-result">1-0</div>');
          window.aqAppendedAt = performance.now();
        }, 500));
      } });
    });

    for (const error of ["quota", "token_rejected", "unreachable", "asleep", "busy", "illegal_position", "game_over",
      "bad_response", "all_unavailable", "mismatch"]) {
      await test("Browser error " + error, async () => {
        const { since } = await setup(error, error === "token_rejected" ? { token: "hf_RejectedFixture12345" } : {});
        await withPage("lichess-analysis", async (page, ui) => {
          await ui("launcher").click();
          await ui("best").click();
          await code(ui, error);
          if (error === "busy") {
            // The mock sends Retry-After: 20; the retry stays off and counts down.
            assert.match(await ui("error-action").textContent(), /Try again in \d+ s/);
            assert(await ui("error-action").isDisabled());
          }
          await shot(page, "error-" + error);
          assert.equal(posts(since).length, ["unreachable", "asleep", "all_unavailable"].includes(error) ? 2 : 1);
          if (["mismatch", "illegal_position"].includes(error)) {
            assert.match(await ui("error-action").textContent(), /Work from the pieces/);
            await ui("error-action").click();
            assert(!await ui("explain").isVisible());
          }
        });
      });
    }

    await test("Browser primary 503 uses the backup and shows its recorded reply", async () => {
      const { since } = await setup("backup");
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        await output(ui, "backup");
        await shot(page, "trying-backup");
        await output(ui, "result");
        assert.deepEqual(posts(since).map((r) => r.server), ["boneyland", "hugging-apps"]);
        assert.match(await ui("result-footer").textContent(), /hugging-apps/i);
      });
    });

    await test("Browser Survival: 90 seconds of heartbeats keep the original worker and attempt alive", async () => {
      const { since } = await setup("survival");
      const original = await worker(ctx);
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        await output(ui, "thinking");
        await shot(page, "thinking");
        await output(ui, "still_waiting", 68000);
        assert.match(await ui("wait").textContent(), /Still waiting/);
        await shot(page, "still-waiting");
        await output(ui, "result", 40000);
        assert.equal(await worker(ctx), original);
        assert.deepEqual(posts(since).map((r) => r.server), ["boneyland"]);
        assert(Date.now() - get(since).started >= 89000);
      });
    });

    await test("Browser Timeout: an accepted job aborts at 45 seconds and reports a timeout without asking the backup", async () => {
      const { since } = await setup("timeout");
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        await until(() => get(since)?.aborted, 53000);
        const primary = get(since);
        assert(Math.abs(primary.aborted - primary.started - 45000) <= 2500);
        await code(ui, "timeout", 8000);
        assert.deepEqual(posts(since).map((r) => r.server), ["boneyland"]);
        await shot(page, "error-timeout");
      });
    });

    for (const action of ["cancel", "navigate", "tab"]) {
      await test("Browser streaming mock observes abort on " + action, async () => {
        const { since } = await setup("cancel");
        await withPage("lichess-analysis", async (page, ui) => {
          await ui("launcher").click();
          await ui("best").click();
          const stream = await until(() => get(since));
          const when = Date.now();
          if (action === "navigate") await navigate(page, "lichess-in-progress");
          else if (action === "tab") await page.close();
          else await ui(action).click();
          await until(() => stream.aborted, 1300);
          assert(stream.aborted - when <= 1000, String(stream.aborted - when));
          assert.equal(posts(since).length, 1);
        });
      });
    }

    await test("Browser XSS corpus, network allowlist and isolated-world token denial", async () => {
      const fake = "hf_fixtureOnly123";
      const { since } = await setup("xss", { token: fake });
      await withPage("lichess-analysis", async (page, ui) => {
        const probe = await isolated(page, async () => {
          try {
            const got = await chrome.storage.local.get("token");
            return { readable: true, hasToken: Object.hasOwn(got, "token") };
          } catch { return { readable: false, hasToken: false }; }
        });
        assert.deepEqual(probe, { readable: false, hasToken: false });
        await ui("launcher").click();
        await ui("best").click();
        await output(ui, "result");
        const analysis = await ui("analysis").evaluate((el) => [...el.querySelectorAll("*")].map((node) =>
          [node.localName, [...node.attributes].map((attr) => [attr.name, attr.value])]));
        for (const [name, attrs] of analysis) {
          assert(["p", "ul", "ol", "li", "h4", "strong", "em", "code"].includes(name), name);
          for (const [key, value] of attrs) assert(name === "li" && key === "value" && /^\d+$/.test(value));
        }
        assert.equal(await page.evaluate(() => window.aqExecuted), undefined);
        assert.doesNotMatch(await ui("analysis").textContent(), /DROP_SVG|<PIECE|<SQUARE|hf_fixtureOnly123/);
        assert.match(await ui("analysis").textContent(), /&lt;img/);
        const calls = mock.calls.slice(since);
        assert.deepEqual(calls.map((r) => r.auth === "Bearer " + fake), [true, true]);
        assert.deepEqual(calls.map((r) => r.method), ["POST", "GET"]);
        assert.deepEqual(Object.keys(calls[0].body), ["data"]);
        assert.deepEqual(calls[0].body.data.slice(0, 4), [START, OPENING.join(" "), 2048, 0.6]);
        assert.equal(calls[0].body.data.length, 5);
        assert(calls.every((r) => HOSTS.has(r.host) && !r.cookie && !r.referrer));
        assert.deepEqual(outside, []);
      });
    });

    await test("Browser token echoed by a server never appears in the panel", async () => {
      const token = "hf_EchoedToken12345678";
      await setup("echo", { token });
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        await output(ui, "result");
        const text = await page.evaluate((host) => document.querySelector(host).shadowRoot.textContent, selectors.host);
        assert.match(text, /\[(?:token removed|redacted)\]/);
        assert(!text.replace(/[*_\x60~\s]/g, "").includes(token.slice(3)), "token reassembled in the panel");
      });
    });

    await test("Browser keyboard-only ask, Escape and site shortcut isolation", async () => {
      const { since } = await setup();
      await withPage("chesscom-review", async (page, ui) => {
        const focus = async (locator, event) => {
          for (let i = 0; i < 30; i++) {
            if (await locator.evaluate((el) => el.getRootNode().activeElement === el)) return;
            await page.keyboard.press(event);
          }
          throw new Error("Keyboard could not reach intended control");
        };
        // Site handlers in both phases, on window and document, registered after the extension loaded.
        await page.evaluate(() => {
          window.siteShortcutCount = 0;
          const count = () => window.siteShortcutCount++;
          for (const target of [window, document]) for (const capture of [true, false]) target.addEventListener("keydown", count, capture);
        });
        await ui("launcher").waitFor();
        await focus(ui("launcher"), "Tab");
        await page.keyboard.press("Enter");
        await ui("panel").waitFor();
        assert(await ui("panel").evaluate((el) => el.getRootNode().activeElement === el));
        await page.evaluate(() => { window.siteShortcutCount = 0; window.siteEarlyKeys = 0; });
        await focus(ui("explain"), "Tab");
        await page.keyboard.press("Enter");
        await output(ui, "result");
        assert.equal(posts(since).length, 1);
        assert.equal(await page.evaluate(() => window.siteShortcutCount), 0);
        // The page's own window capture listener, registered while the page parsed (before document_idle), saw none.
        assert.equal(await page.evaluate(() => window.siteEarlyKeys), 0);
        await page.keyboard.press("Escape");
        await ui("panel").waitFor({ state: "hidden" });
        assert(await ui("launcher").evaluate((el) => el.getRootNode().activeElement === el));
        await ui("launcher").click();
        await page.locator("#site-previous").focus();
        await page.keyboard.press("Escape");
        assert(await ui("panel").isVisible());
      });
    });

    await test("Browser ten SPA navigations retain one launcher and stable timer and listener counts", async () => {
      await setup();
      await withPage("chesscom-analysis", async (page, ui) => {
        const stats = await isolated(page, () => ({ host: document.querySelectorAll('[data-testid="aq-host"]').length,
          timer: document.querySelector('[data-testid="aq-host"]').shadowRoot.querySelectorAll('[data-testid="aq-timer"]').length }));
        const proxy = await ctx.newCDPSession(page);
        const counts = () => proxy.send("Memory.getDOMCounters");
        // Count real timers in the content scripts' world: every setTimeout/setInterval still pending.
        await isolated(page, () => {
          const live = globalThis.aqLiveTimers = new Set();
          const wrap = (set, once) => {
            const original = globalThis[set];
            globalThis[set] = (fn, ms, ...args) => {
              const id = original((...a) => { if (once) live.delete(id); if (typeof fn === "function") fn(...a); }, ms, ...args);
              live.add(id);
              return id;
            };
          };
          wrap("setTimeout", true);
          wrap("setInterval", false);
          for (const clear of ["clearTimeout", "clearInterval"]) {
            const original = globalThis[clear];
            globalThis[clear] = (id) => { live.delete(id); return original(id); };
          }
          return true;
        });
        const timers = async () => { await sleep(1500); return isolated(page, () => globalThis.aqLiveTimers.size); };
        let baseline, baseTimers;
        // The first open builds the panel's controls, so the baseline is taken after one round trip.
        for (let i = -1; i < 10; i++) {
          if (i === 0) { baseTimers = await timers(); await proxy.send("HeapProfiler.collectGarbage"); baseline = await counts(); }
          await ui("launcher").click();
          await navigate(page, i % 2 ? "chesscom-analysis" : "chesscom-review");
          await ui("explain").waitFor();
          await ui("close").click();
          await ui("launcher").waitFor();
          assert.equal(await ui("host").count(), 1);
          assert.equal(await ui("launcher").count(), 1);
        }
        assert.equal(await timers(), baseTimers, "pending timers after 10 navigations");
        await proxy.send("HeapProfiler.collectGarbage");
        const after = await counts();
        assert.equal(after.jsEventListeners, baseline.jsEventListeners);
        assert.equal(stats.host, 1);
        assert.equal(stats.timer, 0);
        assert.equal(await ui("out").locator('[data-testid="aq-timer"]').count(), 0);
        await proxy.detach();
      });
    });

    for (const id of ["lichess-analysis", "chesscom-review"]) {
      await test("Browser overlap or remembered dock at 1280×800 and 1440×900 for " + id, async () => {
        await setup();
        for (const viewport of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
          await withPage(id, async (page, ui) => {
            await ui("launcher").click();
            const panel = await ui("panel").boundingBox();
            const occludes = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
            const board = await page.locator(".fixture-board").boundingBox(), nav = await page.locator(".site-controls").boundingBox();
            assert(panel && board && nav);
            await shot(page, id + "-layout-" + viewport.width);
            const left = await ui("panel").evaluate((el) => el.classList.contains("left"));
            await ui("dock").click();
            const docked = await ui("panel").evaluate((el) => el.classList.contains("left"));
            assert.equal(docked, !left);
            await ui("close").click();
            await ui("launcher").click();
            assert.equal(await ui("panel").evaluate((el) => el.classList.contains("left")), docked);
            const prefs = await (await worker(ctx)).evaluate(() => chrome.storage.local.get("dock"));
            assert.equal(prefs.dock, docked ? "left" : "right");
            if (occludes(panel, board) || occludes(panel, nav)) await shot(page, id + "-redocked-" + viewport.width);
          }, { viewport });
        }
      });
    }

    for (const [name, fail] of [["cancelled", false], ["extension_reloaded", true]]) {
      await test("Browser port state " + name, async () => {
        const { since } = await setup();
        await withPage("lichess-analysis", async (page, ui) => {
          if (fail) await isolated(page, () => {
            chrome.runtime.connect = () => { throw new Error("Extension context invalidated"); };
          });
          else await isolated(page, () => {
            chrome.runtime.connect = () => ({ onMessage: { addListener() {} },
              onDisconnect: { addListener: (cb) => setTimeout(cb, 20) }, postMessage() {}, disconnect() {} });
          });
          await ui("launcher").click();
          await ui("best").click();
          await code(ui, name);
          await shot(page, "error-" + name);
          assert.equal(posts(since).length, 0);
        });
      });
    }

    // Nothing past the viewport edge and every control target at least 24×24 px (inline links in text excepted).
    const layoutProblems = (page, host) => page.evaluate((host) => {
      const root = host ? document.querySelector(host).shadowRoot : document;
      const scope = host ? root.querySelector('[data-testid="aq-panel"]') : document.documentElement;
      const box = scope.getBoundingClientRect(), problems = [];
      if (box.left < -0.5 || box.top < -0.5 || box.right > innerWidth + 0.5 || (host && box.bottom > innerHeight + 0.5))
        problems.push("outside the viewport: " + JSON.stringify(box));
      if (scope.scrollWidth > scope.clientWidth + 1) problems.push("horizontal overflow " + scope.scrollWidth + " > " + scope.clientWidth);
      for (const el of root.querySelectorAll("button, input, select, textarea, summary, a")) {
        if (!el.getClientRects().length || el.closest("p, li")) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 24 || r.height < 24) problems.push(`${el.dataset.testid || el.id || el.localName} is ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
      return problems;
    }, host);
    // True 200% zoom: a 1280×800 window at device scale 2 lays out as 640×400 CSS px, like Chrome's 200% zoom.
    await test("Browser 200% zoom: panel and options fit, keep 24 px targets and work by keyboard", async () => {
      await setup();
      const zoom = async (page) => {
        const cdp = await ctx.newCDPSession(page);
        await cdp.send("Emulation.setDeviceMetricsOverride", { width: 640, height: 400, deviceScaleFactor: 2, mobile: false });
        return cdp;
      };
      await withPage("lichess-analysis", async (page, ui) => {
        const cdp = await zoom(page);
        assert.equal(await page.evaluate(() => devicePixelRatio), 2);
        await ui("launcher").waitFor();
        await ui("launcher").focus();
        await page.keyboard.press("Enter");
        await ui("explain").waitFor();
        assert.deepEqual(await layoutProblems(page, selectors.host), [], "panel at 200%");
        for (let i = 0; i < 30 && !await ui("best").evaluate((el) => el.getRootNode().activeElement === el); i++) await page.keyboard.press("Tab");
        await page.keyboard.press("Enter");
        await output(ui, "result");
        assert.deepEqual(await layoutProblems(page, selectors.host), [], "result at 200%");
        // Captured through CDP at the emulated size, so the image shows the 200% layout.
        assert.equal(await page.evaluate(() => innerWidth), 640);
        fs.writeFileSync(path.join(out, "zoom200-result.png"), Buffer.from((await cdp.send("Page.captureScreenshot")).data, "base64"));
        await cdp.detach();
      });
      const page = await ctx.newPage();
      try {
        const cdp = await zoom(page);
        await page.goto(new URL("options.html", (await worker(ctx)).url()).href);
        assert.deepEqual(await layoutProblems(page, null), [], "options at 200%");
        await page.keyboard.press("Tab");
        assert.notEqual(await page.evaluate(() => document.activeElement?.localName), "body", "keyboard focus enters the options page");
        assert.equal(await page.evaluate(() => innerWidth), 640);
        fs.writeFileSync(path.join(out, "zoom200-options.png"), Buffer.from((await cdp.send("Page.captureScreenshot")).data, "base64"));
        await cdp.detach();
      } finally { await page.close(); }
    });

    for (const viewport of [{ width: 320, height: 568 }, { width: 640, height: 400 }]) {
      const size = viewport.width + "x" + viewport.height;
      await test("Browser panel and options fit " + size + " with 24 px targets", async () => {
        await setup();
        await withPage("lichess-analysis", async (page, ui) => {
          await ui("launcher").click();
          await ui("explain").waitFor();
          assert.deepEqual(await layoutProblems(page, selectors.host), [], "ask view");
          await shot(page, "narrow-ask-" + size);
          await ui("best").click();
          await output(ui, "result");
          assert.deepEqual(await layoutProblems(page, selectors.host), [], "result view");
          await shot(page, "narrow-result-" + size);
        }, { viewport });
        const page = await ctx.newPage();
        try {
          await page.setViewportSize(viewport);
          await page.goto(new URL("options.html", (await worker(ctx)).url()).href);
          assert.deepEqual(await layoutProblems(page, null), [], "options");
          await page.screenshot({ path: path.join(out, "narrow-options-" + size + ".png"), fullPage: true });
        } finally { await page.close(); }
      });
    }

    await test("Browser options: token format, masked token, Remove, exact-origin permission and per-origin consent", async () => {
      const sw = await worker(ctx);
      const stored = (keys) => sw.evaluate((keys) => chrome.storage.local.get(keys), keys);
      await sw.evaluate(() => chrome.storage.local.remove(["token", "tokenFor", "custom"]));
      const page = await ctx.newPage();
      try {
        await page.goto(new URL("options.html", sw.url()).href);
        const t = (id) => page.locator(`[data-testid="opt-${id}"]`);
        await t("token").fill("hf_short");
        await t("token-save").click();
        assert.match(await t("token-error").textContent(), /doesn't look like/i);
        assert.equal((await stored("token")).token, undefined);
        const token = "hf_OptionsFixture1234567";
        await t("token").fill(token);
        await t("token-save").click();
        await until(async () => (await t("saved-token").textContent()).includes("hf_…4567"));
        assert.equal((await stored("token")).token, token);
        // The full token is in neither the markup nor any field value, also after a reload.
        const dom = () => page.evaluate(() => document.documentElement.outerHTML + [...document.querySelectorAll("input")].map((i) => i.value).join(" "));
        assert(!(await dom()).includes(token));
        await page.reload();
        await until(async () => (await t("saved-token").textContent()).includes("hf_…4567"));
        assert(!(await dom()).includes(token));
        // Stub Chrome's permission prompt and record exactly what is asked for.
        await page.evaluate(() => {
          window.aqAsked = [];
          chrome.permissions.request = async (p) => { window.aqAsked.push(p); return true; };
          chrome.permissions.remove = async () => true;
        });
        const first = "https://queentest.hf.space", second = "https://other-space.hf.space";
        await t("custom-origin").fill(first + "/some/page");
        await t("custom-consent").check();
        await t("custom-save").click();
        await until(async () => (await stored("custom")).custom?.origin === first);
        assert.deepEqual((await stored("tokenFor")).tokenFor, [first]);
        await page.screenshot({ path: path.join(out, "options-saved.png"), fullPage: true });
        // A different server needs its own opt-in: the earlier consent is not carried over.
        await t("custom-origin").fill(second);
        await t("custom-save").click();
        await until(async () => (await stored("custom")).custom?.origin === second);
        assert.deepEqual((await stored("tokenFor")).tokenFor, []);
        assert.deepEqual(await page.evaluate(() => window.aqAsked), [{ origins: [first + "/*"] }, { origins: [second + "/*"] }]);
        await t("token-remove").click();
        await until(async () => (await stored("token")).token === undefined);
        assert.doesNotMatch(await t("saved-token").textContent(), /hf_/);
      } finally {
        await page.close();
        await sw.evaluate(() => chrome.storage.local.remove(["token", "tokenFor", "custom"]));
      }
    });

    await test("Browser quota rescue: the action opens Settings at the three-step token guide, and saving a token re-asks on the game tab by itself", async () => {
      const { since } = await setup("quota-token");
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        await code(ui, "quota");
        assert.match(await ui("error-action").textContent(), /token/i);
        const opened = ctx.waitForEvent("page", { predicate: (p) => p.url().endsWith("/options.html#token"), timeout: WAIT });
        await ui("error-action").click();
        const options = await opened;
        await options.waitForLoadState("domcontentloaded");
        // The guide: three steps with their links, in the section the address points at, scrolled to the top.
        const steps = options.locator('[data-testid="opt-token-steps"] > li');
        assert.deepEqual(await steps.locator("strong").allTextContents(), ["Create a free account", "Create a read token", "Paste it here"]);
        assert.deepEqual(await steps.locator("a").evaluateAll((all) => all.map((a) => [a.href, a.target, a.rel])),
          [["https://huggingface.co/join", "_blank", "noopener noreferrer"], ["https://huggingface.co/settings/tokens", "_blank", "noopener noreferrer"]]);
        assert.deepEqual(await options.evaluate(() => { const s = document.querySelector("#token"); return [s.matches("section:target"), s.contains(document.querySelector('[data-testid="opt-token"]')), Math.round(s.getBoundingClientRect().top)]; }),
          [true, true, 0]);
        assert.deepEqual(seriousOrCritical(await withAxe(options, () => axe.run())), []);
        await options.screenshot({ path: path.join(out, "options-token-guide.png") });
        await slowTidy(page, 1500); // the game tab's next answer waits a moment, so its first status line can be read
        const token = "hf_QuotaRecovery1234567";
        await options.locator('[data-testid="opt-token"]').fill(token);
        await options.locator('[data-testid="opt-token-save"]').click();
        await until(async () => /Token saved\. A game tab that ran out of quota is asking again by itself\./.test(await options.locator('[data-testid="opt-token-status"]').textContent()));
        // TEMPORARY, see LOGIC: until the worker sends it, the test sends the worker's message by hand.
        if (!LOGIC.token) await (await worker(ctx)).evaluate(async () => {
          for (const tab of await chrome.tabs.query({})) chrome.tabs.sendMessage(tab.id, { type: "tokenSaved" }).catch(() => {});
        });
        // No click on the game tab, which is in the background: it asks again and says why.
        await until(async () => /^Token saved\. Asking again…/.test(await ui("status").textContent()));
        await output(ui, "result", 15000);
        assert.deepEqual(posts(since).map((r) => r.auth), [undefined, "Bearer " + token]);
        await options.close();
        await page.bringToFront();
        assert.match(await ui("headline").textContent(), /Queen plays 3\.\.\.Be7/);
        await shot(page, "result-after-token");
      });
    });

    await test("Browser options live regions are rendered and empty before their first message, and every message state passes axe (round 5)", async () => {
      const sw = await worker(ctx);
      await sw.evaluate(() => chrome.storage.local.remove(["token", "tokenFor", "custom"]));
      const page = await ctx.newPage();
      try {
        await page.goto(new URL("options.html", sw.url()).href);
        const t = (id) => page.locator(`[data-testid="opt-${id}"]`);
        const said = (id, text) => until(async () => text.test(await t(id).textContent()));
        const scan = async (name) => {
          await page.screenshot({ path: path.join(out, name + ".png"), fullPage: true });
          assert.deepEqual(seriousOrCritical(await withAxe(page, () => axe.run())), [], name);
        };
        // Before any message each region is empty, rendered (not display: none) and in the accessibility tree.
        const regions = { "token-error": "alert", "token-status": "status", "primary-status": "status", "custom-error": "alert", "custom-status": "status",
          "ai-error": "alert", "ai-status": "status", "answers-status": "status" };
        for (const [id, role] of Object.entries(regions)) {
          assert.deepEqual(await t(id).evaluate((el) => [el.getAttribute("role"), el.textContent, el.checkVisibility(), getComputedStyle(el).display !== "none"]),
            [role, "", true, true], id);
        }
        const cdp = await ctx.newCDPSession(page);
        const { nodes } = await cdp.send("Accessibility.getFullAXTree");
        await cdp.detach();
        assert.deepEqual(nodes.filter((n) => !n.ignored && ["alert", "status"].includes(n.role?.value)).map((n) => n.role.value).sort(),
          Object.values(regions).sort(), "empty regions in the accessibility tree");
        // Then every message the page can show, each scanned while it is on screen.
        await t("token-save").click();
        await said("token-error", /Paste a token first/);
        await scan("options-token-empty");
        await t("token").fill("hf_short");
        await t("token-save").click();
        await said("token-error", /doesn't look like/);
        await scan("options-token-error");
        await t("token").fill("hf_OptionsAxeFixture1234");
        await t("token-save").click();
        await said("token-status", /Token saved/);
        await scan("options-token-saved");
        await t("primary").selectOption("hugging-apps");
        await said("primary-status", /Saved/);
        await t("custom-origin").fill("https://huggingface.co/spaces/someone/queen");
        await t("custom-save").click();
        await said("custom-error", /not its huggingface\.co page/);
        await scan("options-custom-error");
        await page.evaluate(() => { chrome.permissions.request = async () => true; chrome.permissions.remove = async () => true; });
        await t("custom-origin").fill("https://queentest.hf.space");
        await t("custom-save").click();
        await said("custom-status", /Saved\. Choose it under Server/);
        assert.match(await t("custom-saved").textContent(), /Your token is not sent to it/);
        await scan("options-custom-saved");
        await t("custom-remove").click();
        await said("custom-status", /Custom server removed/);
        await t("token-remove").click();
        await said("token-status", /Token removed/);
        await scan("options-removed");
      } finally {
        await page.close();
        await sw.evaluate(() => chrome.storage.local.remove(["token", "tokenFor", "custom", "primary"]));
      }
    });

    // --- The answer card and Chrome's on-device AI (docs/output-format.md), UI half ---
    // A stand-in AQ.tidy() in the content scripts' world hands the panel a fake card shaped like the contract
    // (docs/output-format.md, section 8), so these tests show the rendering whatever the worker and content/format.js
    // do. Queen's reply still comes from the mocked server through the real background. Where the mock's reply has no
    // evaluation or line, `extra` supplies them.
    const fakeTidy = (page, extra, ms = 0) => isolated(page, ({ extra, ms }) => {
      AQ.tidy = (r) => new Promise((resolve) => setTimeout(() => resolve({ ...r, ...extra }), ms));
      return true;
    }, { extra, ms });
    const tall = { viewport: { width: 1280, height: 1500 } }; // the whole card in one screenshot
    const cardText = (ui, name, sel) => ui(name).locator(sel).allTextContents();
    const cardAxe = async (page, name) => assert.deepEqual(seriousOrCritical(await withAxe(page, async ({ context, host }) => {
      const el = document.querySelector(host);
      document.body.append(el); // as in shot(): colour contrast needs the host inside <body>
      try { return await axe.run(context); } finally { document.documentElement.append(el); }
    }, { context: axeTarget(selectors.card), host: selectors.host })), [], name);
    const before = { evaluationText: "White is slightly better by approximately 0.3 pawns.", criticalLine: "3.Bb5 a6 4.Ba4 Nf6" };
    const cardCases = [
      // [name, fixture, mock plan, ask, what the stand-in AQ.tidy() adds, headline, the card's parts in order]
      ["card-best-move", "lichess-recorded", "ok", "best", CARDS.BEST, "Queen plays 4.Nxe5", ["estimate", "position", "why", "idea", "others", "full", "by"]],
      ["card-best-move-rules", "lichess-recorded", "ok", "best", CARDS.RULES, "Queen plays 4.Nxe5", ["estimate", "position", "why", "idea", "others", "full", "by"]],
      ["card-explain-agree", "lichess-analysis", "agree", "explain", { ...CARDS.EXPLAIN, ...before, criticalLine: "3.Bc4 Bc5 4.c3", promising: ["Bb5", "d4"],
        card: { source: "nano", played: null, why: ["Develops the bishop toward f7.", "Prepares to castle."], idea: "Castle, then build the center with c3 and d4.",
          others: [{ san: "Bb5", tag: "Also good", reason: "Pins the knight that defends e5." }, { san: "d4", tag: "Slightly worse", reason: "Opens the center before White has castled." }] } },
        "Queen agrees with 3.Bc4", ["estimate", "position", "why", "idea", "others", "full", "by"]],
      ["card-explain-disagree", "lichess-analysis", "ok", "explain", { ...CARDS.EXPLAIN, ...before }, "3.Bc4 was played. Queen prefers 3.Bb5.",
        ["played", "estimate", "position", "why", "others", "full", "by"]],
      ["card-explain-disagree-unlisted", "lichess-analysis", "ok", "explain", { ...CARDS.EXPLAIN, ...before, promising: ["d4"], card: { ...CARDS.EXPLAIN.card, played: null } },
        "3.Bc4 was played. Queen prefers 3.Bb5.",
        ["estimate", "position", "why", "others", "full", "by"]],
      ["card-board-only", "lichess-board-side", "board-line", "best", { promising: ["c5", "e6"], evaluationText: "Equal for White and Black: the position is balanced.",
        estimate: { ahead: null, words: "About equal", number: null },
        card: { source: "mixed", played: null, why: ["Meets e4 in the center and frees the bishop.", "After 2.Nf3 Black defends the pawn with 2...Nc6."], idea: "Develop the pieces, then castle.",
          others: [{ san: "c5", tag: "Also good", reason: "Fights for d4 from the side." }, { san: "e6", tag: "Slightly worse", reason: "Solid, but it shuts in the bishop on c8." }] } },
        "Queen plays e5", ["estimate", "position", "why", "idea", "others", "full", "by"]],
      ["card-no-clear-move", "lichess-analysis", "truncated", "best", { card: null, estimate: null, promising: [] }, "Queen didn't name a clear move", ["position", "no-card", "full"]],
    ];
    for (const [name, id, plan, ask, extra, headline, parts] of cardCases) {
      await test("Browser " + name + ": the card renders in order, passes axe and fits 320 px", async () => {
        await setup(plan);
        await withPage(id, async (page, ui) => {
          await ui("launcher").click();
          await fakeTidy(page, extra);
          await ui(ask).click();
          await output(ui, "result");
          assert.equal(await ui("headline").textContent(), headline);
          assert.deepEqual(await ui("card").evaluate((card) => [...card.children].map((el) => el.dataset.testid.slice(3))), parts);
          const card = extra.card;
          if (card) {
            assert.deepEqual(await cardText(ui, "why", "ul > li"), card.why);
            assert.equal(await ui("full").evaluate((d) => d.open), false);
            assert(!await ui("analysis").isVisible(), "Queen's full answer is collapsed");
            assert((await ui("by").textContent()).includes("Chrome's built-in AI") === (card.source !== "rules"), card.source);
            for (const part of parts) assert(await ui(part).isVisible(), part);
          } else {
            assert.equal(await ui("full").evaluate((d) => d.open), true);
            assert(await ui("analysis").isVisible() && await ui("truncated").isVisible() && await ui("suggestion").isVisible());
            assert.match(await ui("no-card").textContent(), /no short points, because Queen's move couldn't be checked/);
          }
          if (name === "card-best-move") {
            // The checked data comes from the real background's reply to the recorded answer.
            assert.equal(await ui("line").textContent(), "4.Nxe5 Qf6 5.O-O Ne6 6.d4 d6");
            assert.deepEqual(await cardText(ui, "others", ".mv"), ["4.O-O", "4.c3"]);
            assert.deepEqual(await cardText(ui, "others", ".tag"), ["Slightly worse", "Weakest"]);
            // The chip: light for White, larger than the words beside it, and not what a screen reader is given.
            const chip = ui("estimate").locator(".chip");
            assert.equal(await chip.textContent(), "+1.51");
            assert.deepEqual(await chip.evaluate((el) => [getComputedStyle(el).backgroundColor, el.getAttribute("aria-hidden")]), ["rgb(237, 230, 214)", "true"]);
            const spoken = await ui("card").ariaSnapshot();
            assert.match(spoken, /- paragraph: plus 1\.51, White is better\s+- paragraph: Queen's estimate after 4\.Nxe5/);
            assert.doesNotMatch(spoken, /\+1\.51/);
            assert.match(spoken, /- heading "Why 4\.Nxe5" \[level=4\]\s+- list:\s+- listitem: Captures the central pawn/);
            assert.match(spoken, /- heading "Main line" \[level=4\]\s+- paragraph: 4\.Nxe5 Qf6 5\.O-O Ne6 6\.d4 d6/);
            assert.match(spoken, /- heading "Other moves" \[level=4\]\s+- list:\s+- listitem:/);
            assert.match(spoken, /Queen's full answer/);
            // A move number never wraps away from its moves: each unit of the line is unbreakable.
            assert.deepEqual(await ui("line").locator("span").evaluateAll((all) => all.map((el) => [el.textContent, getComputedStyle(el).whiteSpace])),
              [["4.Nxe5 Qf6", "nowrap"], ["5.O-O Ne6", "nowrap"], ["6.d4 d6", "nowrap"]]);
          }
          if (name === "card-explain-disagree") {
            assert.equal(await ui("verdict").count(), 0, "Queen's note follows the headline directly");
            assert.equal(await ui("played").locator("h4").textContent(), "Queen on 3.Bc4");
            assert.deepEqual(await cardText(ui, "others", ".mv"), ["3.d4"]);
          }
          if (name === "card-explain-disagree-unlisted") assert.equal(await ui("verdict").textContent(), "This explains Bb5. Queen can't judge Bc4 directly.");
          if (name === "card-explain-agree") assert.equal(await ui("verdict").count(), 0);
          if (name === "card-board-only") {
            assert.equal(await ui("line-note").textContent(), "Numbered from this position");
            assert.deepEqual(await cardText(ui, "others", ".mv"), ["c5", "e6"]);
            assert.equal(await ui("estimate").locator(".chip").count(), 0);
          }
          await cardAxe(page, name);
          await shot(page, name);
          if (name === "card-best-move") {
            // The verdict, the estimate, the reasons and the line are on the panel's first screen at 800 px tall.
            await page.setViewportSize({ width: 1280, height: 800 });
            const floor = (await ui("footer").boundingBox()).y;
            for (const part of ["headline", "estimate", "why", "main-line"]) {
              const box = await ui(part).boundingBox();
              assert(box.y + box.height <= floor, part + " is below the first screen");
            }
            await shot(page, "card-first-screen-800");
            await page.setViewportSize(tall.viewport);
            // Nothing Queen wrote is lost: the disclosure opens to the original rendering and the evaluation sentence.
            await ui("full").locator("summary").click();
            assert(await ui("analysis").isVisible() && await ui("eval").isVisible());
            assert.equal(await ui("analysis").locator("p").count(), 4);
            assert.match(await ui("eval").textContent(), /^White is better by approximately 1\.51 pawns/);
            await cardAxe(page, "card-full-answer-open");
            await shot(page, "card-full-answer-open");
            await ui("full").locator("summary").click();
          }
          // 320 px wide: nothing overflows, and the summary and buttons keep 24 px targets.
          await page.setViewportSize({ width: 320, height: tall.viewport.height });
          await sleep(250); // the resize paints, and the panel's 160 ms entry animation (replayed when axe moved the host) ends
          assert.deepEqual(await layoutProblems(page, selectors.host), [], "320 px");
          await shot(page, "narrow-" + name + "-320");
        }, tall);
      });
    }

    // --- 1.1.0 (docs/review/contract-1.1.md), UI half ---
    await test("Browser reply: See Queen's reply sends one more position of the same kind and shows the reply card; passes axe and fits 320 px", async () => {
      const { since } = await setup();
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        await output(ui, "result");
        assert.equal(await ui("reply").count(), 0, "Queen's own move has no reply to see");
        await ui("explain").click();
        await until(async () => /was played/.test(await ui("headline").textContent().catch(() => "")));
        assert.equal(await ui("headline").textContent(), "3.Bc4 was played. Queen prefers 3.Bb5.");
        assert.equal(await ui("reply").textContent(), "See Queen's reply to 3.Bc4");
        await shot(page, "result-reply-offer");
        await ui("reply").focus();
        await page.keyboard.press("Enter");
        await ui("reply-title").waitFor({ timeout: 15000 });
        assert.equal(await ui("context").textContent(), "Queen's reply to 3.Bc4What Black plays against it");
        assert.equal(await ui("headline").textContent(), "Queen plays 3...Be7");
        assert.equal(await ui("verdict").count() + await ui("reply").count(), 0);
        assert.equal(await ui("board").getAttribute("aria-label"), "Board from White's side: Position after 3.Bc4. An arrow marks Queen's move 3...Be7, from f8 to e7.");
        // What went out: Explain's position, the best-move ask, then the same root with the played move added.
        assert.deepEqual(posts(since).map((r) => r.body.data.slice(0, 2)), [[START, "e4 e5 Nf3 Nc6 Bc4"], [START, "e4 e5 Nf3 Nc6"], [START, "e4 e5 Nf3 Nc6 Bc4"]]);
        assert.match(await ui("out").ariaSnapshot(), /- paragraph: Queen's reply to 3\.Bc4\s+- paragraph: What Black plays against it\s+- status:\s+- heading "Queen plays 3\.\.\.Be7" \[level=3\]/);
        await shot(page, "reply-card");
        await page.setViewportSize({ width: 320, height: 900 });
        await sleep(250);
        assert.deepEqual(await layoutProblems(page, selectors.host), [], "320 px");
        await shot(page, "narrow-reply-card-320");
      });
    });

    await test("Browser guess first: typed from the keyboard with no key reaching the site, hinted, locked and answered; passes axe", async () => {
      const { since } = await setup("cancel"); // the mock holds the answer back, so the wait lasts as long as the test needs
      await withPage("chesscom-review", async (page, ui) => {
        const active = (name) => ui(name).evaluate((el) => el.getRootNode().activeElement === el);
        await ui("launcher").click();
        await ui("best").focus();
        // Site handlers for every key event in both phases, on window and document, registered after the extension loaded.
        await page.evaluate(() => {
          window.siteShortcutCount = window.siteEarlyKeys = 0;
          const count = () => window.siteShortcutCount++;
          for (const target of [window, document]) for (const capture of [true, false]) for (const type of ["keydown", "keyup", "keypress"]) target.addEventListener(type, count, capture);
        });
        await page.keyboard.press("Enter");
        await ui("guess").waitFor();
        assert(await active("best"), "the field does not take focus: it stays on the button that was pressed");
        assert.match(await ui("out").ariaSnapshot(), /- text: What would you play\?\s+- textbox "What would you play\?"\s+- button "Guess"\s+- status: Write it like Nf3, exd5 or O-O\. Your guess stays on this device\./);
        await shot(page, "guess-field");
        for (let i = 0; i < 12 && !await active("guess-input"); i++) await page.keyboard.press("Tab");
        assert(await active("guess-input"), "Tab reaches the field");
        // Letters, arrows and the site's usual hotkeys go into the field and nowhere else.
        await page.keyboard.type("Nf9");
        for (const key of ["ArrowLeft", "ArrowRight", "Home", "End", "f", "Backspace"]) await page.keyboard.press(key);
        assert.equal(await ui("guess-input").inputValue(), "Nf9");
        await page.keyboard.press("Enter");
        assert.equal(await ui("guess-said").textContent(), "Nf9 isn't a legal move here. Write it like Nf3, exd5 or O-O.");
        assert.equal(await ui("guess-input").getAttribute("aria-invalid"), "true");
        assert(await active("guess-input"));
        await shot(page, "guess-hint");
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("nf6");
        await page.keyboard.press("Enter");
        assert.equal(await ui("guess-said").textContent(), "You guessed Nf6.");
        assert(await active("guess-change"), "focus stays in the panel when the field goes");
        await shot(page, "guess-locked");
        assert.deepEqual(await page.evaluate(() => [window.siteShortcutCount, window.siteEarlyKeys]), [0, 0], "no key event reached a site listener");
        assert.deepEqual(await layoutProblems(page, selectors.host), []);
        assert.equal(posts(since).length, 1);
        assert.doesNotMatch(JSON.stringify(posts(since).map((r) => r.body)), /Nf6|Nf9|guess/i, "the guess is not in the request");
        // The answer: the guess is final, and the card says how it compares.
        await ui("cancel").click();
        mock.setPlan("ok");
        await slowTidy(page, 1500);
        await ui("best").click();
        await ui("guess-input").fill("Bc5");
        await ui("guess-submit").click();
        await output(ui, "result", 15000);
        assert.equal(await ui("guess-result").textContent(), "You guessed Bc5. Queen plays Be7.");
        assert.equal(await ui("guess").count(), 0);
        await shot(page, "guess-result");
        assert.doesNotMatch(JSON.stringify(posts(since).map((r) => r.body)), /Bc5|guess/i);
        const stored = await (await worker(ctx)).evaluate(() => chrome.storage.local.get(null).then(JSON.stringify));
        assert.doesNotMatch(stored, /Bc5|Nf6|guess"/, "the guess is not stored, with the saved answer or anywhere else");
      });
    });

    await test("Browser mini board: 176 px, drawn from glyphs, labelled, and it follows the pointer and the keyboard along the main line", async () => {
      await setup();
      await withPage("lichess-recorded", async (page, ui) => {
        await ui("launcher").click();
        await fakeTidy(page, CARDS.BEST);
        await ui("best").click();
        await output(ui, "result");
        const board = ui("board"), plies = ui("line").locator("button.ply"), label = () => board.getAttribute("aria-label");
        const home = "Board from White's side: Position after 3...Nd4. An arrow marks Queen's move 4.Nxe5, from f3 to e5.";
        const box = await board.boundingBox();
        assert.deepEqual([Math.round(box.width), Math.round(box.height)], [176, 176]);
        assert.equal(await label(), home);
        assert.match(await ui("position").ariaSnapshot(), /- img "Board from White's side: Position after 3\.\.\.Nd4\./);
        // Every piece is a glyph that fits its 22 px square: no image is fetched, and nothing in the board is focusable.
        const drawn = await board.evaluate((svg) => ({ texts: svg.querySelectorAll("text").length, images: svg.querySelectorAll("image, use, [href]").length,
          sizes: [...svg.querySelectorAll("text")].map((t) => t.getBBox()).map((b) => [Math.round(b.width), Math.round(b.height)]),
          fills: [...new Set([...svg.querySelectorAll("text")].map((t) => getComputedStyle(t).fill))].sort(), arrow: svg.querySelectorAll(".arrow").length }));
        assert.deepEqual([drawn.texts, drawn.images, drawn.arrow], [32, 0, 1]);
        assert(drawn.sizes.every(([w, h]) => w >= 8 && w <= 22 && h >= 12 && h <= 26), JSON.stringify(drawn.sizes));
        assert.deepEqual(drawn.fills, ["rgb(25, 20, 31)", "rgb(251, 247, 238)"], "one colour per side");
        assert.deepEqual(await plies.allTextContents(), ["Nxe5", "Qf6", "O-O", "Ne6", "d4", "d6"]);
        // The pointer.
        await plies.nth(2).hover();
        assert.equal(await label(), "Board from White's side, after 5.O-O, from e1 to g1.");
        assert.deepEqual(await board.evaluate((svg) => [svg.querySelectorAll(".hi").length, svg.querySelectorAll(".arrow").length]), [2, 0]);
        assert.deepEqual(await plies.nth(2).evaluate((el) => [el.classList.contains("on"), getComputedStyle(el).backgroundColor]), [true, "rgb(217, 180, 95)"]);
        await shot(page, "card-board-move");
        await page.mouse.move(5, 5);
        assert.equal(await label(), home);
        // The keyboard: Tab steps along the line, and leaving it puts the board back.
        await plies.first().focus();
        assert.equal(await label(), "Board from White's side, after 4.Nxe5, from f3 to e5.");
        await page.keyboard.press("Tab");
        assert.equal(await label(), "Board from White's side, after 4...Qf6, from d8 to f6.");
        await ui("full").locator("summary").focus();
        assert.equal(await label(), home);
        // The board keeps its size at 320 px, and the line moves under it.
        await page.setViewportSize({ width: 320, height: 900 });
        await sleep(250);
        assert.equal(Math.round((await board.boundingBox()).width), 176);
        assert((await ui("main-line").boundingBox()).y >= (await board.boundingBox()).y + 176, "the line wraps under the board");
        assert.deepEqual(await layoutProblems(page, selectors.host), [], "320 px");
      }, tall);
    });

    await test("Browser glossary: a dotted underline and one tooltip, for the pointer and the keyboard, that stays inside the panel; passes axe", async () => {
      await setup();
      await withPage("lichess-recorded", async (page, ui) => {
        await ui("launcher").click();
        await fakeTidy(page, CARDS.BEST);
        await ui("best").click();
        await output(ui, "result");
        const terms = ui("card").locator(".term"), tip = ui("tip");
        assert.deepEqual(await ui("why").locator(".term").allTextContents(), ["material", "space advantage"]);
        assert.deepEqual(await ui("why").locator("ul > li").allTextContents(), CARDS.BEST.card.why, "the text itself is unchanged");
        assert.deepEqual(await terms.first().evaluate((el) => [getComputedStyle(el).textDecorationStyle, getComputedStyle(el).textDecorationLine, el.getAttribute("role"), el.tabIndex, el.title,
          el.getAttribute("aria-description")]), ["dotted", "underline", "term", 0, "", "The pieces and pawns each side has, counted by their usual values."]);
        assert(!await tip.isVisible());
        // Inside the panel, clear of the word it explains.
        const placed = async (term) => {
          const [t, w, p] = [await tip.boundingBox(), await term.boundingBox(), await ui("panel").boundingBox()];
          assert(t.x >= p.x && t.x + t.width <= p.x + p.width && t.y >= 0, "inside the panel: " + JSON.stringify([t, p]));
          assert(t.y + t.height <= w.y + 6 || t.y >= w.y + w.height - 6, "not over the word: " + JSON.stringify([t, w]));
        };
        await terms.first().hover();
        await tip.waitFor();
        assert.equal(await tip.textContent(), "The pieces and pawns each side has, counted by their usual values.");
        assert.equal(await tip.getAttribute("aria-hidden"), "true", "screen readers get the description from the word itself");
        await placed(terms.first());
        await tip.hover(); // onto the tooltip itself: it stays
        assert(await tip.isVisible());
        await page.mouse.move(5, 5);
        await tip.waitFor({ state: "hidden" });
        // A move, in plain words, from the keyboard.
        const move = ui("others").locator(".term").first();
        await move.focus();
        assert.equal(await tip.textContent(), "Nxf3+: knight takes on f3, with check");
        await placed(move);
        await cardAxe(page, "glossary-tip");
        await shot(page, "glossary-tip");
        await page.keyboard.press("Tab");
        assert.equal(await tip.textContent(), "Having both bishops when the opponent doesn't, which usually helps in open positions.", "Tab goes on to the next term");
        await ui("full").locator("summary").focus();
        assert(!await tip.isVisible());
        // Queen's full answer explains its own first mentions.
        await ui("full").locator("summary").click();
        assert(await ui("analysis").locator(".term").count() > 0);
        await cardAxe(page, "glossary-full-answer");
        // 320 px: the tooltip is still inside the panel.
        await page.setViewportSize({ width: 320, height: 900 });
        await sleep(250);
        await ui("others").locator(".term").last().hover();
        await tip.waitFor();
        await placed(ui("others").locator(".term").last());
        assert.deepEqual(await layoutProblems(page, selectors.host), [], "320 px");
      }, tall);
    });

    await test("Browser asleep: a countdown with Try now and Cancel, a retry by itself that leaves the page's focus alone, then the plain Try again", async () => {
      const { since } = await setup("asleep");
      await withPage("chesscom-review", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        await code(ui, "asleep", 15000);
        assert.match(await ui("retry").textContent(), /^Trying again in (?:30|29) s$/);
        assert.deepEqual([await ui("error-action").textContent(), await ui("retry-cancel").textContent()], ["Try now", "Cancel"]);
        assert.match(await ui("error").textContent(), /Ask Queen will try again in 30 seconds\.$/);
        assert.equal(posts(since).length, 2, "the first server, then the backup");
        await shot(page, "error-asleep-countdown");
        assert.deepEqual(await layoutProblems(page, selectors.host), []);
        // 31 seconds on, the panel asks again by itself. Focus is on the page, and stays there although a field appears.
        await page.locator("#site-previous").focus();
        await isolated(page, () => { const real = Date.now; Date.now = () => real() + 31000; document.dispatchEvent(new Event("visibilitychange")); return true; });
        await until(() => posts(since).length === 4);
        assert.equal(await page.evaluate(() => document.activeElement?.id), "site-previous");
        await code(ui, "asleep", 15000);
        assert.match(await ui("retry").textContent(), /^Trying again in (?:30|29) s$/);
        await ui("error-action").click(); // Try now: the second and last retry of this ask
        await until(() => posts(since).length === 6);
        await code(ui, "asleep", 15000);
        assert.equal(await ui("retry").count() + await ui("retry-cancel").count(), 0);
        assert.equal(await ui("error-action").textContent(), "Try again");
        await shot(page, "error-asleep-after-retries");
        // The user's own Try again starts over, and Cancel stops the countdown for good.
        await ui("error-action").click();
        await until(() => posts(since).length === 8);
        await code(ui, "asleep", 15000);
        await ui("retry-cancel").click();
        assert.equal(await ui("retry").count(), 0);
        assert.equal(await ui("error-action").textContent(), "Try again");
        assert(await ui("error-action").evaluate((el) => el.getRootNode().activeElement === el));
        await isolated(page, () => { const real = Date.now; Date.now = () => real() + 60000; document.dispatchEvent(new Event("visibilitychange")); return true; });
        await sleep(400);
        assert.equal(posts(since).length, 8, "cancelled: nothing more is sent");
      });
    });

    await test("Browser Settings: In the panel has two switches, on to begin with, written to storage with a status message; they switch the panel's parts off", async () => {
      await setup();
      const sw = await worker(ctx);
      await sw.evaluate(() => chrome.storage.local.remove(["guessFirst", "glossary"]));
      const page = await ctx.newPage();
      const t = (name) => page.locator(`[data-testid="opt-${name}"]`);
      const stored = () => sw.evaluate(() => chrome.storage.local.get(["guessFirst", "glossary"]));
      try {
        await page.goto(new URL("options.html", sw.url()).href);
        assert.deepEqual([await t("guess-first").isChecked(), await t("glossary").isChecked()], [true, true]);
        assert.deepEqual(await stored(), {}, "nothing is written until a switch is used");
        assert.equal(await t("panel-status").textContent(), "");
        assert.match(await page.locator("main").ariaSnapshot(), /- heading "In the panel" \[level=2\]\s+- checkbox "Let me guess first" \[checked\]\s+- text: Let me guess first[^\n]*\s+- checkbox "Explain chess terms" \[checked\]/);
        await t("guess-first").focus();
        await page.keyboard.press("Space");
        await until(async () => await t("panel-status").textContent() === "Guess first: off. It applies the next time you open the panel.");
        assert.deepEqual(await stored(), { guessFirst: false });
        await page.getByText("Explain chess terms", { exact: true }).click(); // the label switches it too
        await until(async () => await t("panel-status").textContent() === "Chess terms: off. It applies the next time you open the panel.");
        assert.deepEqual(await stored(), { guessFirst: false, glossary: false });
        assert.deepEqual(seriousOrCritical(await withAxe(page, () => axe.run())), []);
        await page.screenshot({ path: path.join(out, "options-in-the-panel.png") });
        await page.reload();
        assert.deepEqual([await t("guess-first").isChecked(), await t("glossary").isChecked()], [false, false], "the page shows what is stored");
        // The panel follows them through the background's getPrefs. (Skipped until the logic lands: see LOGIC.)
        if (LOGIC.prefs) await withPage("lichess-recorded", async (game, ui) => {
          mock.setPlan("backup"); // a second or so of thinking
          await ui("launcher").click();
          await ui("best").click();
          await output(ui, "backup", 15000).catch(() => {});
          assert.equal(await ui("guess").count(), 0, "no guess field");
          await output(ui, "result", 15000);
          assert.equal(await game.locator('[data-testid="aq-host"] .term').count(), 0, "no glossary marks");
          assert(await ui("board").isVisible());
        });
        await t("guess-first").check();
        await t("glossary").check();
        await until(async () => await t("panel-status").textContent() === "Chess terms: on. It applies the next time you open the panel.");
        assert.deepEqual(await stored(), { guessFirst: true, glossary: true });
      } finally {
        await page.close();
        await sw.evaluate(() => chrome.storage.local.remove(["guessFirst", "glossary"]));
      }
    });

    await test("Browser tidying: a slow formatter shows a polite status with Cancel, then the answer once; Cancel drops it", async () => {
      const { since } = await setup();
      await withPage("lichess-recorded", async (page, ui) => {
        await ui("launcher").click();
        await fakeTidy(page, CARDS.BEST, 1500);
        // Count every headline the panel ever shows for this ask.
        await page.evaluate(({ host, headline }) => {
          window.aqHeadlines = [];
          new MutationObserver(() => {
            const text = document.querySelector(host).shadowRoot.querySelector(headline)?.textContent;
            if (text && window.aqHeadlines.at(-1) !== text) window.aqHeadlines.push(text);
          }).observe(document.querySelector(host).shadowRoot, { subtree: true, childList: true, characterData: true });
        }, { host: selectors.host, headline: selectors.headline });
        await ui("best").click();
        await output(ui, "tidying");
        const status = await ui("status").ariaSnapshot();
        assert.match(status, /- status:\s+- paragraph: Queen has answered\.\s+- paragraph: Position after 3\.\.\.Nd4, White to move\s+- paragraph: Shortening it on this device\./);
        assert(await ui("cancel").isVisible());
        assert.equal(await ui("headline").count(), 0);
        await shot(page, "card-tidying");
        await output(ui, "result");
        assert.deepEqual(await cardText(ui, "why", "li"), CARDS.BEST.card.why);
        await sleep(600);
        assert.deepEqual(await page.evaluate(() => window.aqHeadlines), ["Queen plays 4.Nxe5"], "shown once");
        // Cancel while tidying: nothing is shown, also after the formatter resolves.
        await ui("ask-again").click();
        await output(ui, "tidying");
        await ui("cancel").click();
        await sleep(1800);
        assert(!await ui("out").isVisible());
        assert.equal(await ui("headline").count(), 0);
        assert.equal(posts(since).length, 2);
      });
    });

    // --- 1.0.1: asks that outlive the panel, the lichess link, the review request, saved answers ---
    const launcherText = (ui) => ui("launcher").locator("span:not([aria-hidden])").textContent();
    await test("Browser closing the panel keeps the ask: the launcher says Thinking…, then Answer ready, and reopening shows the answer", async () => {
      const { since } = await setup();
      await withPage("lichess-recorded", async (page, ui) => {
        await ui("launcher").click();
        await slowTidy(page, 3000);
        await ui("best").click();
        await ui("cancel").waitFor();
        await ui("close").click();
        await ui("launcher").waitFor();
        assert.equal(await ui("launcher").getAttribute("data-state"), "thinking");
        assert.equal(await launcherText(ui), "Thinking…");
        assert.match(await ui("launcher").ariaSnapshot(), /button "Ask Queen: Thinking…"/);
        assert.equal(await ui("launcher-live").textContent(), "");
        await shot(page, "launcher-thinking");
        await until(async () => await ui("launcher").getAttribute("data-state") === "ready");
        assert.equal(await launcherText(ui), "Answer ready");
        assert.match(await ui("launcher").ariaSnapshot(), /button "Ask Queen: Answer ready"/);
        assert.match(await ui("launcher-live").ariaSnapshot(), /^- status: Queen's answer is ready\./);
        // The gold dot only decorates the words beside it.
        assert.deepEqual(await ui("launcher").evaluate((el) => [getComputedStyle(el, "::after").backgroundColor, getComputedStyle(el, "::after").width]), ["rgb(217, 180, 95)", "8px"]);
        await shot(page, "launcher-ready");
        assert.equal(get(since).aborted, undefined, "the stream was not aborted");
        await ui("launcher").click();
        await output(ui, "result");
        assert.match(await ui("headline").textContent(), /Queen plays 4\.Nxe5/);
        assert.equal(await ui("out").evaluate((el) => el.getRootNode().activeElement === el), true, "focus is on the answer");
        assert.equal(posts(since).length, 1);
        await ui("close").click();
        await ui("launcher").waitFor();
        assert.equal(await launcherText(ui), "Ask Queen");
        assert.match(await ui("launcher").ariaSnapshot(), /^- button "Ask Queen"/);
        // The status region outside the panel adds nothing to the page's scroll area.
        const [withIt, without] = await page.evaluate((host) => {
          const el = document.querySelector(host), size = () => [document.documentElement.scrollWidth, document.documentElement.scrollHeight];
          const withIt = size();
          el.remove();
          const without = size();
          document.documentElement.append(el);
          return [withIt, without];
        }, selectors.host);
        assert.deepEqual(withIt, without);
      });
    });

    await test("Browser closed panel: the ask outlives the close and two launcher ticks, and a move to a game in progress aborts it", async () => {
      const { since } = await setup("cancel");
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        const stream = await until(() => get(since));
        await ui("close").click();
        await sleep(2500);
        assert.equal(stream.aborted, undefined, "closing does not abort");
        assert.equal(await ui("launcher").getAttribute("data-state"), "thinking");
        const when = Date.now();
        await navigate(page, "lichess-in-progress");
        await until(() => stream.aborted, 2500);
        assert(stream.aborted - when <= 2000, String(stream.aborted - when));
        await until(async () => !await ui("launcher").isVisible());
        assert.equal(await ui("launcher-live").textContent(), "");
        assert.equal(await ui("headline").count(), 0);
        assert.equal(posts(since).length, 1);
      });
    });

    await test("Browser result links to lichess analysis for the analysed position: a plain link, with no request until it is clicked", async () => {
      const { since } = await setup();
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("explain").click();
        await output(ui, "result");
        // Explain 3.Bc4: Queen analysed the position before it.
        assert.deepEqual(await ui("lichess").evaluate((a) => [a.localName, a.href, a.target, a.rel, a.textContent]),
          ["a", "https://lichess.org/analysis/standard/" + NC6.replace(/ /g, "_"), "_blank", "noopener noreferrer", "Check with an engine on lichess (opens in a new tab)"]);
        assert(await ui("lichess").isVisible());
        assert.deepEqual(await ui("out").evaluate((out) => ["aq-copy-fen", "aq-ask-again", "aq-lichess", "aq-result-footer"].map((id) =>
          [...out.querySelectorAll("[data-testid]")].findIndex((el) => el.dataset.testid === id)).every((at, i, all) => at >= 0 && (!i || at > all[i - 1]))), true);
        await shot(page, "result-lichess-link");
        await page.setViewportSize({ width: 320, height: 800 });
        await sleep(250);
        assert.deepEqual(await layoutProblems(page, selectors.host), [], "320 px");
        assert.deepEqual(mock.calls.slice(since).map((r) => r.host), Array(2).fill("boneyland-queen-pawn-8.hf.space"), "only the ask itself");
        assert.deepEqual(outside, []);
      });
    });

    await test("Browser review request: one line under the answer, ended from the keyboard, passes axe and fits 320 px", async () => {
      await setup();
      const extensionId = new URL((await worker(ctx)).url()).host;
      await withPage("lichess-recorded", async (page, ui) => {
        // A stand-in for the background's half: getPrefs says askRating until setPrefs has said ratingSeen.
        await isolated(page, () => {
          const real = chrome.runtime.sendMessage.bind(chrome.runtime), sets = globalThis.aqSets = [];
          chrome.runtime.sendMessage = async (m) => {
            if (m?.type === "setPrefs") sets.push(m.prefs);
            const out = await real(m);
            return m?.type === "getPrefs" ? { ...out, askRating: !sets.some((p) => p.ratingSeen === true) } : out;
          };
          return true;
        });
        await ui("launcher").click();
        await fakeTidy(page, CARDS.BEST);
        await ui("best").click();
        await output(ui, "result");
        assert(await ui("rate").isVisible());
        const said = await ui("rate").ariaSnapshot();
        assert.match(said, /text: Finding this useful\? A review helps other players find Ask Queen\./);
        assert.match(said, /link "Review it on the Chrome Web Store \(opens in a new tab\)"/);
        assert.match(said, /button "Don't ask again"/);
        assert.deepEqual(await ui("rate-link").evaluate((a) => [a.href, a.target, a.rel]),
          [`https://chromewebstore.google.com/detail/${extensionId}/reviews`, "_blank", "noopener noreferrer"]);
        assert.equal(await ui("out").locator('[data-testid="aq-rate"]').count(), 1);
        assert.equal(await ui("rate").evaluate((el) => el.nextElementSibling), null, "the last thing under the answer");
        await ui("rate").scrollIntoViewIfNeeded();
        await cardAxe(page, "review request");
        await shot(page, "result-review-request");
        await page.setViewportSize({ width: 320, height: tall.viewport.height });
        await sleep(250);
        assert.deepEqual(await layoutProblems(page, selectors.host), [], "320 px");
        await shot(page, "narrow-result-review-request-320");
        assert.deepEqual(await isolated(page, () => globalThis.aqSets), [], "showing it writes nothing");
        await ui("rate-dismiss").focus();
        await page.keyboard.press("Enter");
        assert(!await ui("rate").isVisible());
        assert.deepEqual(await isolated(page, () => globalThis.aqSets.map((p) => p.ratingSeen)), [true]);
        assert.equal(await ui("out").evaluate((el) => el.getRootNode().activeElement === el), true, "focus stays in the answer");
        // Never again: not after the panel is opened again, and not under the next answer.
        await ui("close").click();
        await ui("launcher").click();
        await ui("ask-again").click();
        await output(ui, "result");
        assert.equal(await ui("rate").count(), 0);
        assert.equal((await isolated(page, () => globalThis.aqSets)).length, 1);
      }, tall);
    });

    await test("Browser Settings: Saved answers shows the count, clears on a click with a status message, follows storage and passes axe", async () => {
      const sw = await worker(ctx);
      const t = (page, id) => page.locator(`[data-testid="opt-answers-${id}"]`);
      // A stand-in for the background's answerCount and clearAnswers, in place before options.js runs. null: no reply.
      const stub = (count) => {
        const state = window.aqAnswers = { count, asked: [] }, real = chrome.runtime.sendMessage.bind(chrome.runtime);
        chrome.runtime.sendMessage = async (m) => {
          if (!["answerCount", "clearAnswers"].includes(m?.type)) return real(m);
          state.asked.push(m.type);
          if (state.count === null) return undefined;
          if (m.type === "answerCount") return { count: state.count };
          const cleared = state.count;
          state.count = 0;
          return { ok: true, cleared };
        };
      };
      const scan = async (page, name) => {
        await page.screenshot({ path: path.join(out, name + ".png"), fullPage: true });
        assert.deepEqual(seriousOrCritical(await withAxe(page, () => axe.run())), [], name);
      };
      for (const [count, line, said] of [
        [12, "12 answers are saved on this device.", "Cleared 12 saved answers."],
        [1, "1 answer is saved on this device.", "Cleared 1 saved answer."],
        [0, "No answers are saved on this device.", "There were no saved answers."],
        [null, "Couldn't count the saved answers.", "Couldn't clear the saved answers."],
      ]) {
        const page = await ctx.newPage();
        try {
          await page.addInitScript(stub, count);
          await page.goto(new URL("options.html", sw.url()).href);
          await until(async () => await t(page, "count").textContent() === line);
          assert.deepEqual([await t(page, "status").getAttribute("role"), await t(page, "status").textContent()], ["status", ""], "no message before a click");
          assert.deepEqual(await page.evaluate(() => window.aqAnswers.asked), ["answerCount"], "nothing is cleared on load");
          const region = await page.locator('section[aria-labelledby="answers-h"]').ariaSnapshot();
          assert.match(region, /heading "Saved answers" \[level=2\]/);
          assert.match(region, /on this device for up to 30 days[\s\S]*never leave this browser[\s\S]*button "Clear saved answers"/);
          if (count === 12) await scan(page, "options-answers");
          await t(page, "clear").focus();
          await page.keyboard.press("Enter");
          await until(async () => await t(page, "status").textContent() === said);
          await until(async () => await t(page, "count").textContent() === (count === null ? line : "No answers are saved on this device."));
          assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), "opt-answers-clear", "focus stays on the button");
          if (count !== 12) continue;
          await scan(page, "options-answers-cleared");
          // Answers saved, or cleared by the background, while this page is open: the count follows storage changes.
          await page.evaluate(() => { window.aqAnswers.count = 5; return chrome.storage.local.set({ aqTestTick: Date.now() }); });
          await until(async () => await t(page, "count").textContent() === "5 answers are saved on this device.");
          assert.equal(await t(page, "status").textContent(), said, "the last message stays");
        } finally {
          await page.close();
          await sw.evaluate(() => chrome.storage.local.remove("aqTestTick"));
        }
      }
    });

    await test("Browser Settings: Chrome's on-device AI shows each state, downloads only on a click with progress, and passes axe", async () => {
      const sw = await worker(ctx);
      const t = (page, id) => page.locator(`[data-testid="opt-ai-${id}"]`);
      // A LanguageModel stand-in, in place before options.js runs. "absent" removes the API as on an older Chrome.
      const mockAi = (state) => {
        delete globalThis.LanguageModel;
        if (typeof LanguageModel !== "undefined") Object.defineProperty(globalThis, "LanguageModel", { value: undefined, configurable: true, writable: true });
        if (state === "absent") return;
        const calls = window.aqAi = { availability: [], create: [], destroyed: 0 };
        let now = state;
        globalThis.LanguageModel = {
          availability: async (options) => { calls.availability.push(options); if (now === "throws") throw new Error("not now"); return now; },
          create: (options) => {
            calls.create.push({ byClick: navigator.userActivation.isActive, options: JSON.parse(JSON.stringify(options)), monitor: typeof options.monitor });
            const monitor = new EventTarget();
            options.monitor(monitor);
            return new Promise((resolve, reject) => {
              window.aqAiProgress = (loaded) => monitor.dispatchEvent(Object.assign(new Event("downloadprogress"), { loaded, total: 1 }));
              window.aqAiDone = () => { now = "available"; resolve({ destroy: () => calls.destroyed++ }); };
              window.aqAiFail = (message) => reject(new Error(message));
            });
          },
        };
      };
      const errors = [];
      const open = async (state) => {
        const page = await ctx.newPage();
        page.on("pageerror", (err) => errors.push(state + ": " + err.message));
        await page.addInitScript(mockAi, state);
        await page.goto(new URL("options.html", sw.url()).href);
        await until(async () => await t(page, "state").getAttribute("data-state"));
        return page;
      };
      const scan = async (page, name) => {
        await page.screenshot({ path: path.join(out, name + ".png"), fullPage: true });
        assert.deepEqual(seriousOrCritical(await withAxe(page, () => axe.run())), [], name);
      };
      const english = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
      for (const [state, shown, line, detail] of [
        ["available", "available", "Ready on this device.", /uses it to shorten Queen's answers/],
        ["downloadable", "downloadable", "Not downloaded yet.", /several GB\. Chrome downloads it one time and shares it/],
        ["downloading", "downloading", "Chrome is downloading the model.", /several GB/],
        ["unavailable", "unavailable", "Not available on this device.", /22 GB of free disk space, and either a graphics card with more than 4 GB of memory or 16 GB of RAM with 4 or more processor cores.*picked from Queen's own sentences/],
        ["absent", "unsupported", "Not supported by this Chrome.", /no built-in AI model.*picked from Queen's own sentences/],
        ["throws", "unknown", "Chrome didn't say whether its model is ready.", /Reload this page/],
        ["after-download", "unknown", "Chrome didn't say whether its model is ready.", /Reload this page/], // a value this version doesn't know
      ]) {
        const page = await open(state);
        try {
          assert.equal(await t(page, "state").getAttribute("data-state"), shown, state);
          assert.equal(await t(page, "state").textContent(), line, state);
          assert.match(await t(page, "detail").textContent(), detail, state);
          // The Download button only when the model can be downloaded; no progress and no message before a click.
          assert.equal(await t(page, "download").isVisible(), state === "downloadable", state);
          assert.equal(await t(page, "progress").isVisible(), false, state);
          assert.deepEqual([await t(page, "error").textContent(), await t(page, "status").textContent()], ["", ""], state);
          const calls = await page.evaluate(() => window.aqAi);
          if (state === "absent") assert.equal(calls, undefined);
          else {
            assert.deepEqual(calls.availability, [english], state + ": asked once, English in and out");
            assert.deepEqual(calls.create, [], state + ": nothing is downloaded on load");
          }
          const region = await page.locator('section[aria-labelledby="ai-h"]').ariaSnapshot();
          assert.match(region, /heading "Chrome's on-device AI \(optional\)" \[level=2\]/);
          assert.match(region, /nothing extra is sent anywhere/);
          if (state !== "after-download") await scan(page, "options-ai-" + shown);
        } finally { await page.close(); }
      }

      // Download: create() runs inside the click, progress is shown, the session is destroyed, the state becomes ready.
      const page = await open("downloadable");
      try {
        assert.equal(await t(page, "download").getAttribute("aria-describedby"), "ai-detail"); // the size is part of the button's description
        await t(page, "download").focus();
        await page.keyboard.press("Enter");
        await until(async () => await t(page, "state").getAttribute("data-state") === "downloading");
        const made = (await page.evaluate(() => window.aqAi)).create;
        assert.deepEqual(made, [{ byClick: true, options: english, monitor: "function" }]);
        assert.equal(await t(page, "download").isVisible(), false);
        assert.equal(await t(page, "status").textContent(), "Download started.");
        assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), "opt-ai-state", "focus moves to the state line");
        assert.deepEqual([await t(page, "percent").textContent(), await t(page, "progress").getAttribute("value")], ["0%", "0"]);
        await page.evaluate(() => window.aqAiProgress(0.42));
        assert.deepEqual([await t(page, "percent").textContent(), await t(page, "progress").evaluate((el) => el.value)], ["42%", 0.42]);
        assert.match(await page.locator('section[aria-labelledby="ai-h"]').ariaSnapshot(), /progressbar "Download progress"/);
        assert.equal(await t(page, "status").textContent(), "Download started.", "the percentage is not announced tick by tick");
        await scan(page, "options-ai-download-progress");
        // Coming back to the tab mid-download keeps the progress on screen.
        await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
        await sleep(100);
        assert(await t(page, "progress").isVisible());
        await page.evaluate(() => { window.aqAiProgress(1); window.aqAiDone(); });
        await until(async () => await t(page, "state").getAttribute("data-state") === "available");
        assert.equal(await t(page, "status").textContent(), "Downloaded. Ask Queen uses it from your next question.");
        assert.equal(await t(page, "progress").isVisible(), false);
        assert.equal(await t(page, "download").isVisible(), false);
        assert.equal((await page.evaluate(() => window.aqAi)).destroyed, 1, "the session is destroyed");
        await scan(page, "options-ai-downloaded");
      } finally { await page.close(); }

      // A download Chrome refuses: an alert, and the button is back.
      const failing = await open("downloadable");
      try {
        await t(failing, "download").click();
        await until(async () => await t(failing, "state").getAttribute("data-state") === "downloading");
        await failing.evaluate(() => window.aqAiFail("The device is on a metered connection."));
        await until(async () => await t(failing, "state").getAttribute("data-state") === "downloadable");
        assert.equal(await t(failing, "error").textContent(), "Chrome couldn't download the model: The device is on a metered connection.");
        assert.equal(await t(failing, "error").getAttribute("role"), "alert");
        assert.equal(await t(failing, "status").textContent(), "");
        assert(await t(failing, "download").isVisible());
        assert.equal(await t(failing, "progress").isVisible(), false);
        await scan(failing, "options-ai-download-failed");
      } finally { await failing.close(); }
      assert.deepEqual(errors, []);
      // Every use of the API in the shipped page is guarded.
      const source = fs.readFileSync(path.join(extension, "options.js"), "utf8");
      assert.equal(source.match(/LanguageModel\./g).length, 2);
      assert.equal(source.match(/typeof LanguageModel [!=]== "undefined"/g).length, 2);
    });

    // What a screen reader is given at each step of docs/a11y-walkthrough.md: Chromium's accessibility tree as
    // Playwright's ARIA snapshot, saved as a11y-tree.txt, with the roles, names and focus moves the doc relies on.
    await test("Browser accessibility tree for each step of the screen-reader walkthrough", async () => {
      const tree = [];
      const snap = async (step, locator) => {
        const text = await locator.ariaSnapshot();
        tree.push("## " + step + "\n" + text + "\n");
        return text;
      };
      const focused = (page) => page.evaluate(() => {
        let el = document.activeElement;
        while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
        return el?.dataset?.testid || el?.localName;
      });
      await setup("busy", { firstUseSeen: false });
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").waitFor();
        assert.match(await snap("Launcher", ui("launcher")), /^- button "Ask Queen"/);
        await ui("launcher").focus();
        await page.keyboard.press("Enter");
        await ui("notice").waitFor();
        assert.equal(await focused(page), "aq-panel", "opening moves focus to the dialog");
        const notice = await snap("First-use notice", ui("panel"));
        assert.match(notice, /^- dialog "Ask Queen"/);
        for (const name of ["Move the panel to the left", "Settings", "Close", "Got it"]) assert(notice.includes(`button "${name}"`), name);
        assert.match(notice, /link "Privacy policy \(opens in a new tab\)"/);
        await ui("notice-ok").click();
        assert.equal(await focused(page), "aq-panel");
        const ask = await snap("Ask", ui("panel"));
        assert.match(ask, /button "Would Queen play 3\.Bc4\?"[\s\S]*button "Queen's move for Black"[\s\S]*paragraph: Queen always explains its own move\. It comments on Bc4 only if it considered it\.[\s\S]*button "Read the board again"/);
        assert.equal(ask.match(/- status/g)?.length, 2, "both status regions are exposed while empty");
        assert.match(ask, /- alert/, "and the alert region");
        assert.doesNotMatch(ask, /♛|×|←/, "decorative glyphs are hidden");
        await ui("best").click();
        await code(ui, "busy");
        const error = await snap("Error with a Retry-After pause", ui("panel"));
        assert.match(error, /- alert:\s+- heading "Queen's servers are busy" \[level=3\]\s+- paragraph: Too many questions/);
        assert.match(error, /button "Try again in \d+ s" \[disabled\]/);
        await page.keyboard.press("Escape");
        await ui("panel").waitFor({ state: "hidden" });
        assert.equal(await focused(page), "aq-launcher", "closing returns focus to the launcher");
      });
      await setup("cancel");
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").focus();
        await page.keyboard.press("Enter");
        await output(ui, "thinking");
        const thinking = await snap("Thinking", ui("panel"));
        assert.match(thinking, /- status:\s+- paragraph: Queen is thinking…\s+- paragraph: Position after 3\.Bc4, Black to move\s+- paragraph: Usually 15 to 60 seconds\./);
        assert.doesNotMatch(thinking.match(/- status:[\s\S]*?Usually[^\n]*/)[0], /\d s(?!\w)/, "the seconds are outside the status region");
        assert.equal(await focused(page), "aq-best", "focus stays on the button that was pressed");
      });
      await setup();
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await ui("best").click();
        await output(ui, "result");
        const result = await snap("Result", ui("panel"));
        assert.match(result, /- status:\s+- heading "Queen plays 3\.\.\.Be7" \[level=3\]/);
        assert.match(result, /Queen's full answer[\s\S]*button "Copy FEN"[\s\S]*button "Ask again"[\s\S]*link "Check with an engine on lichess \(opens in a new tab\)"/);
        await navigate(page, "lichess-start");
        await ui("stale").waitFor();
        const stale = await snap("Stale result", ui("panel"));
        assert.match(stale, /- status: The board has moved\. This answer is for the earlier position\./);
        assert.match(stale, /button "Ask again" \[disabled\]/);
        await navigate(page, "lichess-in-progress");
        await ui("gate").waitFor();
        const gated = await snap("Gated", ui("panel"));
        assert.match(gated, /- status: Available after the game ends\./);
        assert.deepEqual(gated.match(/- button[^\n]*/g), ['- button "Close"']);
      });
      await setup();
      await withPage("lichess-analysis", async (page, ui) => {
        await ui("launcher").click();
        await slowTidy(page, 1500); // long enough to close the panel before the answer is shown
        await ui("best").focus();
        await page.keyboard.press("Enter");
        await ui("cancel").waitFor();
        await page.keyboard.press("Escape");
        await ui("launcher").waitFor();
        assert.match(await snap("Launcher, panel closed while Queen is thinking", ui("launcher")), /button "Ask Queen: Thinking…"/);
        assert.equal(await focused(page), "aq-launcher");
        await until(async () => await ui("launcher").getAttribute("data-state") === "ready");
        assert.match(await snap("Launcher, an answer arrived while the panel was closed", ui("launcher")), /button "Ask Queen: Answer ready"/);
        assert.match(await snap("The launcher's status region", ui("launcher-live")), /^- status: Queen's answer is ready\./);
        await page.keyboard.press("Enter");
        await ui("headline").waitFor();
        assert.equal(await focused(page), "aq-out", "opening moves focus to the answer");
      });
      await setup();
      await withPage("lichess-recorded", async (page, ui) => {
        await ui("launcher").click();
        await fakeTidy(page, CARDS.BEST); // a fake card on the recorded answer, as in the card tests above
        await ui("best").click();
        await output(ui, "result");
        const card = await snap("Result with the answer card", ui("panel"));
        assert.match(card, /- status:\s+- heading "Queen plays 4\.Nxe5" \[level=3\]/);
        assert.match(card, /- paragraph: plus 1\.51, White is better\s+- paragraph: Queen's estimate after 4\.Nxe5/);
        for (const name of ["Why 4.Nxe5", "Main line", "Key idea", "Other moves"]) assert(card.includes(`heading "${name}" [level=4]`), name);
        assert.equal(card.match(/- list:/g)?.length, 2, "the reasons and the other moves are lists");
        assert.doesNotMatch(card, /\+1\.51/, "the chip itself is hidden");
        await ui("full").locator("summary").focus();
        await page.keyboard.press("Enter");
        assert(await ui("analysis").isVisible(), "the disclosure opens from the keyboard");
        assert.match(await snap("Queen's full answer, opened", ui("full")), /heading "Evaluation" \[level=4\]\s+- paragraph: White is better by approximately 1\.51 pawns/);
      });
      const page = await ctx.newPage();
      try {
        await page.goto(new URL("options.html", (await worker(ctx)).url()).href);
        const settings = await snap("Settings", page.locator("body"));
        assert.match(settings, /heading "Ask Queen settings" \[level=1\]/);
        for (const name of ["New token", "Space address"]) assert(settings.includes(`textbox "${name}"`), name);
        for (const name of ["Ask this server first", "It answers like"]) assert(settings.includes(`combobox "${name}"`), name);
        assert.match(settings, /checkbox "Send my Hugging Face token to this server too" \[disabled\]/);
        assert.equal(settings.match(/- alert/g)?.length, 3);
        assert.match(settings, /region "Chrome's on-device AI \(optional\)"/);
        assert.match(settings, /region "Saved answers"[\s\S]*button "Clear saved answers"/);
        await page.locator('[data-testid="opt-token-save"]').click();
        assert.match(await snap("Settings after saving with no token", page.locator("body")), /- alert: Paste a token first\./);
        assert.equal(await focused(page), "opt-token", "focus goes back to the field");
      } finally { await page.close(); }
      fs.writeFileSync(path.join(out, "a11y-tree.txt"), tree.join("\n"));
    });

    await test("Browser options render and pass axe", async () => {
      const page = await ctx.newPage();
      try {
        await page.goto(new URL("options.html", (await worker(ctx)).url()).href);
        assert.match(await page.title(), /Ask Queen/i);
        await page.screenshot({ path: path.join(out, "options.png") });
        const result = await withAxe(page, () => axe.run());
        assert.deepEqual(seriousOrCritical(result), []);
      } finally { await page.close(); }
    });
    // --- The answer card (docs/output-format.md): the two places Gemini Nano can run, with a scripted LanguageModel ---
    {
      const LANG = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
      const probe = `(async () => typeof LanguageModel === "undefined" ? "absent" : String(await Promise.race([
        LanguageModel.availability(${JSON.stringify(LANG)}).catch((e) => "error " + e.name),
        new Promise((resolve) => setTimeout(resolve, 2000, "no answer in 2 s"))])))()`;
      const fake = (plan) => `(${fakeLanguageModel})(${JSON.stringify(plan)})`;
      const install = (plan) => `(() => {
        globalThis.aqSavedLanguageModel = Object.getOwnPropertyDescriptor(globalThis, "LanguageModel") || null;
        Object.defineProperty(globalThis, "LanguageModel", { value: ${fake(plan)}, configurable: true, writable: true });
      })()`;
      const restore = `(() => {
        const saved = globalThis.aqSavedLanguageModel;
        if (saved) Object.defineProperty(globalThis, "LanguageModel", saved); else delete globalThis.LanguageModel;
      })()`;
      const reply = JSON.stringify(BONY_REPLY);

      await test("Browser card: which contexts of this Chromium expose LanguageModel, recorded as evidence", async () => {
        await withPage("lichess-recorded", async (page) => {
          const found = { chromium: browser?.version() || null, worker: await (await worker(ctx)).evaluate(probe),
            contentScript: await isolated(page, probe), page: await page.evaluate(probe) };
          fs.writeFileSync(path.join(out, "nano-contexts.json"), JSON.stringify(found, null, 2) + "\n");
          for (const value of Object.values(found).slice(1)) assert.match(value, /^(?:absent|unavailable|downloadable|downloading|available|error \w+|no answer in 2 s)$/);
        });
      });

      await test("Browser card, content path: AQ.tidy uses its window's LanguageModel and the worker's real token guard", async () => {
        await withPage("lichess-recorded", async (page) => {
          const value = await isolated(page, `(async () => {
            ${install({ reply })};
            try {
              const r = await AQ.tidy(${JSON.stringify(bony)});
              const attached = { ...r, card: null };
              const same = (await AQ.tidy(attached)).card === null;
              return { card: r.card, same, calls: LanguageModel.calls.map((c) => c[0]) };
            } finally { ${restore}; }
          })()`);
          assert.equal(value.card.source, "nano");
          assert.deepEqual(value.card.why, BONY_REPLY.why);
          assert.deepEqual(value.card.others.map((o) => o.tag), ["Slightly worse", "Weakest"]);
          assert.equal(value.same, true);
          assert.deepEqual(value.calls, ["availability", "create", "clone", "prompt", "destroy"]);
          const unready = await isolated(page, `(async () => {
            ${install({ reply, availability: "downloadable" })};
            try { return { source: (await AQ.tidy(${JSON.stringify(bony)})).card.source, calls: LanguageModel.calls.map((c) => c[0]) }; }
            finally { ${restore}; }
          })()`);
          assert.deepEqual(unready, { source: "rules", calls: ["availability"] }, "create() only when available");
        });
      });

      await test("Browser card, worker path: a LanguageModel in the service worker writes the card and the port reports 'tidying'", async () => {
        await setup("ok");
        const sw = await worker(ctx);
        await sw.evaluate(install({ reply, extension: true }));
        try {
          await withPage("lichess-recorded", async (page) => {
            const ask = { type: "ask", mode: "best", fen: START, moves: RECORDED_MOVES.join(" "), played: null,
              snapshot: { placement: RECORDED_FEN.split(" ")[0], side: "w" }, fresh: true };
            const seen = await isolated(page, `new Promise((resolve) => {
              const port = chrome.runtime.connect({ name: "queen" }), seen = [];
              port.onMessage.addListener((m) => { seen.push(m); if (m.result || m.error) { port.disconnect(); resolve(seen); } });
              port.postMessage(${JSON.stringify(ask)});
            })`);
            assert(seen.some((m) => m.status === "tidying"), JSON.stringify(seen.map((m) => m.status || Object.keys(m))));
            const { result } = seen.at(-1);
            assert.equal(result.card.source, "nano");
            assert.deepEqual(result.card.why, BONY_REPLY.why);
            assert.deepEqual(result.estimate, { ahead: "w", words: "White is better", number: "+1.51" });
            assert.deepEqual(result.promising, ["O-O", "c3"]);
            const calls = await sw.evaluate(() => LanguageModel.calls.map((c) => c[0]));
            assert.deepEqual(calls, ["availability", "create", "availability", "clone", "prompt", "destroy"], "warmed up at ask time");
          });
        } finally { await (await worker(ctx)).evaluate(restore); }
      });
    }

    await test("Browser screenshots pass axe in every displayed panel state", () => assert.deepEqual(aes, []));
    await test("Browser reports no unexpected requests, uncaught errors, or mock mismatches", () => {
      assert.deepEqual(outside, []);
      assert.deepEqual(uncaught, []);
      assert.deepEqual(mock.errors, []);
    });
  } finally {
    if (ctx) await ctx.close();
    await mock.close();
  }
  if (packaged) await test("Extracted allowlist zip loads in Chromium", () => launchedSmoke(packaged, temp));
}

module.exports = { runBrowser, launch };
