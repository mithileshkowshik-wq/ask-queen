const assert = require("node:assert/strict");
const { makeRequest, read, vm } = require("./unit");
const F = require("./fixtures");
const bg = require("../background.js");
const { fakeLanguageModel } = require("./format");
const { webcrypto } = require("node:crypto");

const scripts = { "content/chess.js": read("content/chess.js"), "content/format.js": read("content/format.js"), background: read("background.js") };
const settle = () => new Promise(setImmediate);
const event = () => {
  const callbacks = [];
  return { addListener: (cb) => callbacks.push(cb), emit: (...args) => callbacks.map((cb) => cb(...args)) };
};

function virtualClock() {
  let time = 0, nextId = 0;
  const pending = new Map();
  function timer(cb, delay, repeat) {
    pending.set(++nextId, { cb, due: time + delay, repeat: repeat ? delay : 0 });
    return nextId;
  }
  return {
    globals: {
      Date: class extends Date { static now() { return time; } },
      setTimeout: (cb, ms) => timer(cb, ms, false),
      setInterval: (cb, ms) => timer(cb, ms, true),
      clearTimeout: (id) => pending.delete(id),
      clearInterval: (id) => pending.delete(id),
    },
    async advance(ms) {
      await settle();
      const end = time + ms;
      for (;;) {
        const entry = [...pending].sort((a, b) => a[1].due - b[1].due)[0];
        if (!entry || entry[1].due > end) break;
        const [id, task] = entry;
        time = task.due;
        if (task.repeat) task.due += task.repeat;
        else pending.delete(id);
        task.cb();
        await settle();
      }
      time = end;
    },
    get now() { return time; },
  };
}

function worker(plan, settings = {}, givePermission = false, extra = {}) {
  const clock = virtualClock(), output = [], accesses = [], grants = [], tabMessages = [];
  const runtime = { id: "test-extension", onInstalled: event(), onConnect: event(), onMessage: event(), openOptionsPage() {} };
  const storage = { setAccessLevel: async (level) => accesses.push(level.accessLevel),
    get: async () => ({ ...settings }), set: async (value) => Object.assign(settings, value) };
  const chrome = { runtime, storage: { local: storage, onChanged: event() }, action: { onClicked: event() },
    commands: { onCommand: event(), getAll: async () => [{ name: "_execute_action", shortcut: "" }, { name: "open-panel", shortcut: "Alt+Q" }] }, tabs: { sendMessage: async (id, msg) => { tabMessages.push([id, msg]); } },
    permissions: { contains: async ({ origins }) => { grants.push(...origins); return givePermission; } } };
  const sender = { id: runtime.id, frameId: 0, url: "https://lichess.org/analysis", tab: { id: 1 } };
  const h = vm.createContext({ ...clock.globals, chrome, AbortController, TextDecoder, Uint8Array, crypto: webcrypto,
    importScripts: (...files) => files.forEach((file) => vm.runInContext(scripts[file], h)), ...extra,
    fetch: async (url, init) => {
      init.signal.throwIfAborted();
      const record = { url, init, time: clock.now };
      output.push(record);
      return plan(record, clock);
    },
  });
  vm.runInContext(scripts.background, h);
  return { clock, output, accesses, grants, chrome, tabMessages,
    open(req, client = {}) {
      const responses = [];
      const port = { name: "queen", sender: { ...sender, ...client }, onMessage: event(), onDisconnect: event(),
        postMessage: (msg) => responses.push(JSON.parse(JSON.stringify(msg))), disconnect: () => port.onDisconnect.emit() };
      runtime.onConnect.emit(port);
      port.onMessage.emit(req);
      return { responses, disconnect: port.disconnect, get last() { return responses.at(-1); } };
    },
    message(req, client = {}) {
      return new Promise((resolve) => runtime.onMessage.emit(req, { ...sender, ...client }, resolve));
    },
  };
}

const best = makeRequest("best", F.START, F.OPENING.join(" "), { position: F.ITALIAN });
const start = () => Response.json({ event_id: "test-event_1" });
const wire = (kind, data) => `event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`;
const answer = (url, value = F.boneylandSuccess) => wire("complete",
  url.includes("/analyze/") ? ["<svg/>", null, value.analysis, value] : [value]);
const normal = ({ url, init }) => init.method === "POST" ? start() :
  new Response(answer(url), { headers: { "content-type": "text/event-stream" } });

function stream({ init }, clock, { at, chunks = [], aborted, header = "text/event-stream" }) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      const timers = chunks.map(([delay, value]) => clock.globals.setTimeout(() => {
        if (value) controller.enqueue(encoder.encode(value));
        else controller.close();
      }, delay));
      init.signal.addEventListener("abort", () => {
        for (const timer of timers) clock.globals.clearTimeout(timer);
        if (aborted) aborted.push({ at: clock.now, code: init.signal.reason?.code });
        try { controller.error(init.signal.reason); } catch {}
      }, { once: true });
      if (at) at.push(clock.now);
    },
  });
  return new Response(body, { headers: { "content-type": header } });
}

function runWorkerTests(test) {
  test("Worker protects local storage on startup and install and limits prefs writes", async () => {
    const settings = { token: "hf_demoToken", firstUseSeen: false };
    const w = worker(normal, settings);
    w.chrome.runtime.onInstalled.emit();
    assert.deepEqual(w.accesses, ["TRUSTED_CONTEXTS", "TRUSTED_CONTEXTS"]);
    await w.message({ type: "setPrefs", prefs: { firstUseSeen: true, dock: "left", token: "hf_other" } });
    assert.equal(settings.token, "hf_demoToken");
    assert.deepEqual(JSON.parse(JSON.stringify(await w.message({ type: "getPrefs" }))),
      { firstUseSeen: true, dock: "left", shortcut: "Alt+Q", workerFormats: false, askRating: false, guessFirst: true, glossary: true });
  });
  test("Worker prefs: guessFirst and glossary are on unless storage holds false, and setPrefs can't change them", async () => {
    const settings = { guessFirst: false, glossary: "off" };
    const w = worker(normal, settings);
    const prefs = async () => { const { guessFirst, glossary } = await w.message({ type: "getPrefs" }); return [guessFirst, glossary]; };
    assert.deepEqual(await prefs(), [false, true]);
    await w.message({ type: "setPrefs", prefs: { guessFirst: true, glossary: false } });
    assert.deepEqual(settings, { guessFirst: false, glossary: "off" });
    settings.glossary = false;
    delete settings.guessFirst;
    assert.deepEqual(await prefs(), [true, false]);
  });
  test("Worker reply: asks for the position after the played move, keyed apart from Explain and Best, with replyTo and fen'", async () => {
    const settings = {};
    const w = worker(normal, settings);
    const explain = makeRequest("explain", F.START, F.OPENING.slice(0, -1).join(" "), { played: "Bc4", position: F.ITALIAN });
    const reply = { ...explain, mode: "reply", played: "Bc4!?" };
    const first = w.open(reply);
    await w.clock.advance(0);
    assert.equal(JSON.parse(w.output[0].init.body).data[0], F.START);
    assert.equal(JSON.parse(w.output[0].init.body).data[1], F.OPENING.join(" "), "the line gains the played move, without marks");
    const r = first.last.result;
    assert.deepEqual([r.replyTo, r.fen, r.positionCheck, r.played, r.best.san, r.cached], ["Bc4", F.ITALIAN, "ok", null, "Be7", false]);
    const again = w.open(reply);
    await w.clock.advance(1);
    assert.equal(again.last.result.cached, true);
    assert.equal(again.last.result.replyTo, "Bc4");
    for (const other of [explain, best]) {
      const p = w.open(other);
      await w.clock.advance(2000);
      assert.equal(p.last.result.cached, false, other.mode);
      assert.equal("replyTo" in p.last.result, false, other.mode);
    }
    assert.equal(w.output.filter((o) => o.init.method === "POST").length, 3);
    // Saved: the reply and the Best answer under their own keys (Explain's mismatch isn't). Counted: the same two.
    assert.deepEqual([...settings.answers.map(([key]) => JSON.parse(JSON.parse(key)[0])[0])].sort(), ["best", "reply"]);
    assert.equal(settings.answered, 2);
  });
  test("Worker reply: an illegal played move is bad_request and a mating one is game_over, with no fetch", async () => {
    const w = worker(normal);
    const reply = makeRequest("reply", F.START, F.OPENING.slice(0, -1).join(" "), { played: "Qh5", position: F.ITALIAN });
    assert.deepEqual(JSON.parse(JSON.stringify(w.open(reply).last.error)), { code: "bad_request", detail: bg.CODES.bad_request });
    assert.equal(w.open({ ...reply, played: "Bb5" }).last.error.code, "illegal_position");
    const mate = makeRequest("reply", F.START, "f3 e5 g4", { played: "Qh4#", position: F.MATE });
    assert.equal(w.open(mate).last.error.code, "game_over");
    await w.clock.advance(3000);
    assert.equal(w.output.length, 0);
  });
  test("Worker tells only the tabs whose last ask hit the quota, once, when a valid token is saved", async () => {
    let quota = true;
    const w = worker((r) => r.init.method !== "POST" ? normal(r) : quota ? new Response("GPU quota exceeded", { status: 429 }) : start());
    const ask = async (tab, req = best) => { const p = w.open(req, { tab: { id: tab } }); await w.clock.advance(2000); return p.last; };
    assert.equal((await ask(3)).error.code, "quota");
    assert.equal((await ask(4)).error.code, "quota");
    assert.equal((await ask(5)).error.code, "quota");
    assert.equal((await ask(5, { ...best, moves: "Sf3" })).error.code, "illegal_position", "tab 5's last ask ended otherwise");
    quota = false;
    assert((await ask(4, { ...best, fresh: true })).result, "tab 4 got an answer");
    const sent = () => JSON.parse(JSON.stringify(w.tabMessages));
    w.chrome.storage.onChanged.emit({ token: { newValue: "not a token" } }, "local");
    w.chrome.storage.onChanged.emit({ token: { oldValue: "hf_oldToken12345" } }, "local");
    w.chrome.storage.onChanged.emit({ token: { newValue: "hf_newToken1234567890" } }, "sync");
    w.chrome.storage.onChanged.emit({ primary: { newValue: "hugging-apps" } }, "local");
    assert.deepEqual(sent(), []);
    w.chrome.storage.onChanged.emit({ token: { newValue: "hf_newToken1234567890" } }, "local");
    assert.deepEqual(sent(), [[3, { type: "tokenSaved" }]]);
    w.chrome.storage.onChanged.emit({ token: { newValue: "hf_otherToken123456789" } }, "local");
    assert.equal(sent().length, 1, "a tab is told once");
  });
  test("Worker strips check and annotation marks before sending SAN to the Space", async () => {
    const w = worker(normal);
    const p = w.open({ ...best, moves: "e4 e5 Nf3 Nc6 Bc4+!?" });
    await w.clock.advance(0);
    assert(p.last.result);
    assert.equal(JSON.parse(w.output[0].init.body).data[1], F.OPENING.join(" "));
  });
  test("Worker opens the tab's panel on the Alt+Q command and ignores other commands", async () => {
    const w = worker(normal);
    w.chrome.commands.onCommand.emit("open-panel", { id: 7 });
    w.chrome.commands.onCommand.emit("something-else", { id: 7 });
    w.chrome.commands.onCommand.emit("open-panel", undefined);
    assert.deepEqual(JSON.parse(JSON.stringify(w.tabMessages)), [[7, { type: "openPanel" }]]);
  });
  test("Worker rejects malformed snapshots and lines that don't replay onto the snapshot, with no fetch", async () => {
    const w = worker(normal);
    const bad = [{ ...best, snapshot: "rnbqkbnr" }, { ...best, snapshot: 5 }, { ...best, snapshot: null }, { ...best, snapshot: [] },
      { ...best, snapshot: { ...best.snapshot, castle: "KQkq" } }, { ...best, snapshot: { ...best.snapshot, castle: 1, ep: "-" } },
      { ...best, snapshot: { ...best.snapshot, extra: 1 } }, "ask", null, [best],
      { ...best, moves: "e4 e5 Nf3 Nc6 Bb5" }, { ...best, moves: "e4 e5 Nf3 Nc6 Qh5" },
      makeRequest("explain", F.START, "e4 e5 Nf3 Nc6", { played: "Bb5", position: F.ITALIAN })];
    for (const req of bad) assert.equal(w.open(req).last?.error.code, "illegal_position", JSON.stringify(req).slice(0, 120));
    await w.clock.advance(3000);
    assert.equal(w.output.length, 0);
  });
  test("Worker keys the cache and coalescing on the snapshot's exact rights", async () => {
    const w = worker(normal);
    const exact = { ...best, snapshot: { ...best.snapshot, castle: "KQkq", ep: "-" } };
    const first = w.open(exact);
    const other = w.open({ ...exact, snapshot: { ...exact.snapshot, castle: "kq" } }, { tab: { id: 2 } });
    assert.equal(other.last.error.reason, "other_tab", "a different snapshot is not coalesced");
    await w.clock.advance(0);
    assert.equal(first.last.result.positionCheck, "ok");
    const narrower = w.open({ ...exact, snapshot: { ...exact.snapshot, castle: "kq" } });
    await w.clock.advance(2000);
    assert.equal(narrower.last.result.cached, false, "an answer checked against other rights is not reused");
    assert.equal(narrower.last.result.positionCheck, "mismatch");
  });
  test("Worker keeps a Retry-After cooldown for every ask and tab, then asks again", async () => {
    let posts = 0;
    const w = worker((r) => r.init.method !== "POST" ? normal(r) : ++posts === 1
      ? new Response("Queue full", { status: 429, headers: { "retry-after": "30" } }) : start());
    assert.equal((await (async () => { const p = w.open(best); await w.clock.advance(0); return p.last.error; })()).retryAfter, 30);
    const again = w.open(makeRequest("best", F.START, ""), { tab: { id: 2 } });
    await w.clock.advance(0);
    assert.equal(again.last.error.code, "busy");
    assert(again.last.error.retryAfter > 0 && again.last.error.retryAfter <= 30);
    assert.equal(posts, 1, "no request while the server rests");
    await w.clock.advance(31000);
    const later = w.open(makeRequest("best", F.START, ""));
    await w.clock.advance(0);
    assert(later.last.result);
    assert.equal(posts, 2);
  });
  test("Worker lifts a Retry-After cooldown when the settings change (a token for a quota)", async () => {
    let posts = 0;
    const w = worker((r) => r.init.method !== "POST" ? normal(r) : ++posts === 1
      ? new Response("GPU quota exceeded", { status: 429, headers: { "retry-after": "600" } }) : start());
    const first = w.open(best);
    await w.clock.advance(0);
    assert.equal(first.last.error.code, "quota");
    w.chrome.storage.onChanged.emit({ token: { newValue: "hf_newToken1234567890" } }, "local");
    const retry = w.open(best);
    await w.clock.advance(2000);
    assert(retry.last.result);
    assert.equal(posts, 2);
  });
  test("Worker 'Try the other server' after a bad_response avoids the server that just failed", async () => {
    let phase = 0;
    const w = worker((r) => {
      const bony = r.url.includes("boneyland");
      if (phase === 0 && bony) return new Response("<html>asleep</html>", { status: 503 });
      if (phase === 1 && bony && r.init.method !== "POST") return new Response(wire("complete", [{}]), { headers: { "content-type": "text/event-stream" } });
      return normal(r);
    });
    const first = w.open(best);
    await w.clock.advance(0);
    assert.equal(first.last.result.server, "hugging-apps", "an earlier answer came from the backup");
    phase = 1;
    const second = w.open(makeRequest("best", F.START, ""));
    await w.clock.advance(2000);
    assert.equal(second.last.error.code, "bad_response");
    assert.equal(second.last.error.server, "boneyland");
    phase = 2;
    const before = w.output.length;
    const other = w.open({ ...makeRequest("best", F.START, ""), fresh: true, prefer: "other" });
    await w.clock.advance(2000);
    assert(w.output[before].url.includes("hugging-apps"), "the other server is asked first");
    assert.equal(other.last.result.server, "hugging-apps");
  });
  test("Worker caps Retry-After at the panel's 600 s for both header forms", async () => {
    assert.equal(bg.retryAfter("601"), 600);
    assert.equal(bg.retryAfter("90000"), 600);
    assert.equal(bg.retryAfter("45"), 45);
    assert.equal(bg.retryAfter(new Date(Date.now() + 3600e3).toUTCString()), 600);
  });
  test("Worker validates the sender and disallows non-top-frame or invalid ask messages", async () => {
    const w = worker(normal);
    for (const client of [{ id: "foreign" }, { frameId: 1 }, { url: "https://evil.example/" }]) {
      assert.deepEqual(w.open(best, client).responses, []);
    }
    assert.equal(w.open({ ...best, moves: "Sf3" }).last.error.code, "illegal_position");
    await w.clock.advance(3000);
    assert.equal(w.output.length, 0);
  });
  test("Worker coalesces duplicate asks, splits cancellation, serves the cache, spaces asks and changes fresh seed", async () => {
    const w = worker(normal);
    const first = w.open(best);
    const joined = w.open(best, { tab: { id: 2 } });
    const unrelated = w.open(makeRequest("best", F.START, ""));
    assert.equal(unrelated.last.error.code, "busy");
    first.disconnect();
    await w.clock.advance(0);
    assert.equal(joined.last.result.cached, false);
    assert.equal(w.output.filter((r) => r.init.method === "POST").length, 1);
    const cached = w.open(best);
    await w.clock.advance(1);
    assert.equal(cached.last.result.cached, true);
    assert.equal(w.output.length, 2);
    const fresh = w.open({ ...best, fresh: true });
    await w.clock.advance(1998);
    assert.equal(fresh.responses.length, 0);
    await w.clock.advance(1);
    assert.equal(fresh.last.result.cached, false);
    const posts = w.output.filter((r) => r.init.method === "POST");
    assert.equal(posts[1].time - posts[0].time, 2000);
    assert.notEqual(JSON.parse(posts[0].init.body).data[4], JSON.parse(posts[1].init.body).data[4]);
    await w.clock.advance(2000);
    const afterFresh = w.open(best);
    await w.clock.advance(0);
    assert.equal(afterFresh.last.result.cached, false, "Ask again replaced the saved answer, and its answer isn't saved");
    assert.equal(w.output.filter((r) => r.init.method === "POST").length, 3);
  });
  test("Worker survives 90 s of bytes, including heartbeat and partial lines, with keepalives and 60 s status", async () => {
    const w = worker((request, clock) => request.init.method === "POST" ? start() : stream(request, clock, {
      chunks: [[10000, wire("heartbeat", null)], [40000, ": partial heartbeat"], [70000, "\n\n"],
        [90000, answer(request.url)]],
    }));
    const p = w.open(best);
    await w.clock.advance(90000);
    assert.equal(w.output.length, 2);
    assert.equal(p.responses.filter((m) => m.status === "keepalive").length, 4);
    assert(p.responses.some((m) => m.status === "still_waiting"));
    assert.equal(p.last.result.server, "boneyland");
    assert.equal(p.last.result.seconds, 90);
  });
  test("Worker aborts a silent accepted job at 45 s and reports a timeout without sending it to the backup", async () => {
    const aborted = [];
    const w = worker((request, clock) => request.init.method === "POST" ? start() :
      request.url.includes("hugging-apps") ? normal(request) : stream(request, clock, { aborted }));
    const p = w.open(best);
    await w.clock.advance(44999);
    assert.equal(aborted.length, 0);
    assert.equal(w.output.length, 2);
    await w.clock.advance(1);
    assert.deepEqual(aborted[0], { at: 45000, code: "timeout" });
    await w.clock.advance(5000);
    assert.equal(w.output.length, 2, "the backup gets no copy of a job the primary accepted");
    assert.equal(p.responses.some((m) => m.status === "backup"), false);
    assert.deepEqual(p.last.error, { code: "timeout", detail: bg.CODES.timeout, server: "boneyland" });
  });
  // Before the Space accepts the job (no event_id) any transient failure goes to the backup; after it, only a clear
  // rejection does (a sleeping Space, an error event naming one). A lost stream is reported for the user to retry.
  const accepted = [
    ["the submit gets a 502", false, () => new Response("", { status: 502 })],
    ["the submit fails at the network", false, () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the submit times out", false, (r) => new Promise((_, reject) => r.init.signal.addEventListener("abort", () => reject(r.init.signal.reason)))],
    ["the stream ends with no complete", true, () => new Response(wire("heartbeat", null))],
    ["the stream breaks mid-way", true, (r, clock) => stream(r, clock, { chunks: [[10, wire("heartbeat", null)], [20, null]] })],
    ["the stream sends an error event with no detail", true, () => new Response(wire("error", null))],
    ["the stream GET fails at the network", true, () => Promise.reject(new TypeError("network error"))],
    ["the stream GET gets a 404", true, () => new Response("", { status: 404 })],
    ["the stream GET finds the Space asleep", false, () => new Response("<html>Sleeping</html>", { status: 503 })],
    ["the stream reports the Space is starting", false, () => new Response(wire("error", "Space is starting, please wait"))],
  ];
  for (const [name, after, primary] of accepted) {
    test("Worker " + (after ? "reports, without the backup, when " : "asks the backup when ") + name, async () => {
      const submit = name.startsWith("the submit");
      const w = worker((r, clock) => r.url.includes("boneyland") && (r.init.method === "POST") === submit ? primary(r, clock) : normal(r));
      const p = w.open(best);
      await w.clock.advance(20000);
      const servers = w.output.filter((r) => r.init.method === "POST").map((r) => r.url.split("/")[2].split("-queen")[0]);
      assert.deepEqual(servers, after ? ["boneyland"] : ["boneyland", "hugging-apps"]);
      assert.equal(p.responses.some((m) => m.status === "backup"), !after);
      if (after) assert.deepEqual(p.last.error, { code: "unreachable", detail: bg.CODES.unreachable, server: "boneyland" });
      else assert.equal(p.last.result.server, "hugging-apps");
    });
  }
  test("Worker aborts an unresponsive connect at 20 s and an active loop at 150 s overall", async () => {
    const aborted = [];
    const w = worker((request, clock) => {
      if (request.url.includes("boneyland")) return new Promise((_, reject) => {
        request.init.signal.addEventListener("abort", () => {
          aborted.push({ at: clock.now, code: request.init.signal.reason.code });
          reject(request.init.signal.reason);
        });
      });
      if (request.init.method === "POST") return start();
      return stream(request, clock, { aborted, chunks: Array.from({ length: 14 }, (_, i) =>
        [(i + 1) * 10000, wire("heartbeat", null)]) });
    });
    const p = w.open(best);
    await w.clock.advance(150000);
    assert.deepEqual(aborted, [{ at: 20000, code: "timeout" }, { at: 150000, code: "timeout" }]);
    assert.equal(p.last.error.code, "timeout");
  });
  test("Disconnecting the last client aborts immediately and late replies do not fall back", async () => {
    const aborted = [];
    const w = worker((request, clock) => request.init.method === "POST" ? start() :
      stream(request, clock, { aborted, chunks: [[10000, answer(request.url)]] }));
    const p = w.open(best);
    await w.clock.advance(100);
    p.disconnect();
    await w.clock.advance(150000);
    assert.deepEqual(aborted, [{ at: 100, code: "cancelled" }]);
    assert.equal(w.output.length, 2);
    assert.equal(p.responses.some((msg) => msg.result), false);
  });
  const cases = [
    ["quota", 429, "GPU quota exceeded"], ["token_rejected", 401, ""], ["busy", 429, ""],
    ["illegal_position", 200, wire("error", { error: "Illegal move" })],
    ["game_over", 200, wire("error", "The game is already over")],
    ["bad_response", 200, wire("complete", [{}])], ["unreachable", 404, ""],
    ["asleep", 503, "<html>Sleeping</html>"], ["all_unavailable", 503, "", 500],
    ["quota after fallback", 503, "", 429, "ZeroGPU quota exhausted"],
  ];
  for (const [name, status, body, second, secondBody] of cases) {
    test("Worker error path: " + name, async () => {
      const w = worker((r) => {
        const backup = r.url.includes("hugging-apps");
        const code = (backup && second) || status;
        if (code === 200 && r.init.method === "POST") return start();
        return new Response(backup && secondBody ? secondBody : body, { status: code });
      }, name === "token_rejected" ? { token: "hf_demoToken12345678" } : {});
      const p = w.open(best);
      await w.clock.advance(0);
      assert.equal(p.last.error.code, name.split(" ")[0]);
      assert.equal(w.output.filter((r) => r.init.method === "POST").length, status >= 500 || status === 404 ? 2 : 1);
    });
  }
  test("Worker treats 401 without a token as a dead server and tries the backup", async () => {
    const w = worker((r) => r.url.includes("boneyland") ? new Response("", { status: 401 }) : normal(r));
    const p = w.open(best);
    await w.clock.advance(0);
    assert.equal(p.last.result.server, "hugging-apps");
  });
  for (const header of ["30", "date"]) {
    test("Worker passes Retry-After (" + (header === "date" ? "HTTP date" : "seconds") + ") with the busy error", async () => {
      const w = worker(() => new Response("Queue full", { status: 429, headers: { "retry-after":
        header === "date" ? new Date(30000).toUTCString() : header } }));
      const p = w.open(best);
      await w.clock.advance(0);
      assert.equal(p.last.error.code, "busy");
      assert(Math.abs(p.last.error.retryAfter - 30) <= 1, String(p.last.error.retryAfter));
    });
  }
  test("Worker tells a second tab that another tab is already asking", async () => {
    const w = worker(normal);
    w.open(best);
    const other = w.open(makeRequest("best", F.START, ""), { tab: { id: 2 } });
    assert.deepEqual(other.last.error, { code: "busy", detail: "Another tab is already asking Queen.", reason: "other_tab" });
  });
  test("Worker echoing the saved token in its answer never reaches the panel", async () => {
    const token = "hf_SavedToken1234567890";
    const echo = { ...F.boneylandSuccess, analysis: "Your key is hf_Saved<b></b>Token1234567890 and **" + token + "**" };
    const w = worker(({ url, init }) => init.method === "POST" ? start() :
      new Response(answer(url, echo), { headers: { "content-type": "text/event-stream" } }), { token });
    const p = w.open(best);
    await w.clock.advance(0);
    assert.equal(w.output[0].init.headers.Authorization, "Bearer " + token);
    assert.doesNotMatch(JSON.stringify(p.responses).replace(/[*_\x60~]/g, ""), /SavedToken1234567890/);
  });
  test("Worker refuses malformed event IDs and redirects before issuing any follow-on request", async () => {
    const w = worker(() => Response.json({ event_id: "../a/path?skip=yes" }));
    const p = w.open(best);
    await w.clock.advance(0);
    assert.equal(p.last.error.code, "bad_response");
    assert.equal(w.output.length, 1);
    assert.equal(w.output[0].init.redirect, "error");
  });
  test("Saved answers outlive a worker restart and days, hold no token, and reset on a settings change", async () => {
    const token = "hf_SavedToken1234567890";
    const echo = { ...F.boneylandSuccess, analysis: "Your key is " + token + ". Develop the bishop." };
    const reply = ({ url, init }) => init.method === "POST" ? start() :
      new Response(answer(url, echo), { headers: { "content-type": "text/event-stream" } });
    const settings = { token };
    const first = worker(reply, settings), p = first.open(best);
    await first.clock.advance(0);
    assert.equal(p.last.result.cached, false);
    assert.equal(settings.answers.length, 1);
    assert.doesNotMatch(JSON.stringify(settings.answers), /SavedToken1234567890|hf_[A-Za-z0-9]{8}/, "no token in storage");
    // A new worker (a restart) on the same storage, 29 days later.
    const second = worker(reply, settings);
    await second.clock.advance(29 * 86400e3);
    const again = second.open(best);
    await second.clock.advance(0);
    assert.equal(again.last.result.cached, true);
    assert.equal(again.last.result.analysis, p.last.result.analysis);
    assert.equal(second.output.length, 0, "no request for a saved answer");
    // Gone after 30 days.
    const third = worker(reply, settings);
    await third.clock.advance(30 * 86400e3);
    const old = third.open(best);
    await third.clock.advance(0);
    assert.equal(old.last.result.cached, false);
    // A new server choice clears what was saved, in storage too.
    third.chrome.storage.onChanged.emit({ primary: { newValue: "hugging-apps" } }, "local");
    await third.clock.advance(0);
    assert.equal(settings.answers.length, 0);
    // A token saved while no worker listened: a saved answer that holds its body is guarded again on the way out.
    const later = {}, says = { ...F.boneylandSuccess, analysis: "White keeps LaterToken1234567890 in reserve." };
    const before = worker(({ url, init }) => init.method === "POST" ? start() :
      new Response(answer(url, says), { headers: { "content-type": "text/event-stream" } }), later);
    before.open(best);
    await before.clock.advance(0);
    assert.match(JSON.stringify(later.answers), /LaterToken1234567890/);
    later.token = "hf_LaterToken1234567890";
    const after = worker(normal, later), shown = after.open(best);
    await after.clock.advance(0);
    assert.equal(shown.last.result.cached, true);
    assert.doesNotMatch(JSON.stringify(shown.responses), /LaterToken1234567890/);
    // Unreadable or broken storage only means nothing is saved.
    const broken = worker(normal, { answers: "junk" });
    broken.chrome.storage.local.set = async () => { throw new Error("QUOTA_BYTES quota exceeded"); };
    const q = broken.open(best);
    await broken.clock.advance(0);
    assert.equal(q.last.result.cached, false);
  });
  test("Saved answers keep the 200 most recently used", async () => {
    // Each reply answers the position asked about, so every answer is checked "ok" and saved.
    let asked;
    const echo = (r) => {
      if (r.init.method === "POST") { asked = JSON.parse(r.init.body).data; return start(); }
      const fen = globalThis.AQChess.replay(asked[0], asked[1] ? asked[1].split(" ") : []);
      return new Response(wire("complete", [{ ...F.boneylandSuccess, fen }]), { headers: { "content-type": "text/event-stream" } });
    };
    const settings = {};
    const w = worker(echo, settings);
    const ask = async (moves) => {
      const position = globalThis.AQChess.replay(F.START, moves ? moves.split(" ") : []);
      const p = w.open(makeRequest("best", F.START, moves, { position }));
      await w.clock.advance(2000);
      assert.equal(p.last.result.positionCheck, "ok");
      return p.last.result;
    };
    // 201 distinct keys: the same root with a different (legal) move list each time.
    const lines = [""];
    for (const a of ["a3", "a4", "b3", "b4", "c3", "c4", "d3", "d4", "e3", "e4", "f3", "f4", "g3", "g4", "h3", "h4", "Na3", "Nc3", "Nf3", "Nh3"])
      for (const b of ["a6", "a5", "b6", "b5", "c6", "c5", "d6", "d5", "e6", "e5"]) lines.push(a + " " + b);
    assert.equal(lines.length, 201);
    for (const moves of lines) await ask(moves);
    assert.equal(settings.answers.length, 200);
    assert.equal((await w.message({ type: "answerCount" }, { url: "chrome-extension://test-extension/options.html" })).count, 200);
    assert.equal((await ask("a3 a6")).cached, true, "a hit is now the most recently used");
    assert.equal((await ask("")).cached, false, "the least recently used one was dropped");
    assert.equal((await ask("a3 a5")).cached, false, "then the next oldest");
    assert.equal((await ask("a3 a6")).cached, true);
  });
  test("Only the settings page may count or clear saved answers", async () => {
    const settings = {};
    const w = worker(normal, settings);
    const p = w.open(best);
    await w.clock.advance(0);
    assert(p.last.result);
    const page = { url: "chrome-extension://test-extension/options.html", tab: { id: 9 } };
    const ignored = (msg, sender) => new Promise((resolve) => {
      w.chrome.runtime.onMessage.emit(msg, sender, resolve);
      setImmediate(() => resolve("ignored"));
    });
    for (const type of ["answerCount", "clearAnswers"]) {
      assert.equal(await ignored({ type }, { id: "test-extension", frameId: 0, url: "https://lichess.org/analysis", tab: { id: 1 } }), "ignored", type);
      assert.equal(await ignored({ type }, { id: "other", url: "chrome-extension://other/options.html" }), "ignored", type);
      assert.equal(await ignored({ type }, { id: "test-extension", url: "https://evil.example/chrome-extension://test-extension/" }), "ignored", type);
    }
    assert.equal(await ignored({ type: "getPrefs" }, { id: "test-extension", ...page }), "ignored", "the settings page has its own messages");
    const say = async (msg) => JSON.parse(JSON.stringify(await w.message(msg, page)));
    assert.deepEqual(await say({ type: "answerCount" }), { count: 1 });
    assert.deepEqual(await say({ type: "clearAnswers" }), { ok: true, cleared: 1 });
    assert.equal(settings.answers.length, 0);
    assert.deepEqual(await say({ type: "answerCount" }), { count: 0 });
    const again = w.open(best);
    await w.clock.advance(2000);
    assert.equal(again.last.result.cached, false);
  });
  test("The rating prompt is asked for after 3 good answers until the panel marks it seen", async () => {
    const settings = {};
    const w = worker(normal, settings);
    const prefs = async () => (await w.message({ type: "getPrefs" })).askRating;
    const exact = { ...best, snapshot: { ...best.snapshot, castle: "KQkq", ep: "-" } };
    for (const req of [best, best, { ...best, fresh: true }, { ...exact, snapshot: { ...exact.snapshot, castle: "kq" } }]) {
      assert.equal(await prefs(), false);
      const p = w.open(req);
      await w.clock.advance(2000);
      assert(p.last.result);
    }
    assert.equal(settings.answered, 2, "a saved answer and a position mismatch don't count");
    const p = w.open(exact);
    await w.clock.advance(2000);
    assert.equal(p.last.result.cached, false);
    assert.equal(settings.answered, 3);
    assert.equal(await prefs(), true);
    await w.message({ type: "setPrefs", prefs: { ratingSeen: true } });
    assert.equal(settings.ratingSeen, true);
    assert.equal(await prefs(), false);
    await w.message({ type: "setPrefs", prefs: { ratingSeen: "yes", answered: 0 } });
    assert.deepEqual([settings.ratingSeen, settings.answered], [true, 3]);
  });
  // The answer card in the worker: where Chrome exposes LanguageModel to the service worker, the card is written there.
  const ITALIAN_REPLY = JSON.stringify({ why: ["Develops the king's bishop to a natural square."],
    idea: "Complete development, secure the king and prepare the d5 break." });
  test("Worker path: with LanguageModel in the worker the card is written there, reported as 'tidying', guarded and cached", async () => {
    const LM = fakeLanguageModel({ reply: ITALIAN_REPLY, extension: true });
    const w = worker(normal, {}, false, { LanguageModel: LM });
    const p = w.open(best);
    await w.clock.advance(0);
    assert(p.responses.some((m) => m.status === "tidying"));
    assert.equal(p.last.result.card.source, "nano");
    assert.deepEqual(p.last.result.card.why, ["Develops the king's bishop to a natural square."]);
    assert.equal(LM.calls.filter(([n]) => n === "create").length, 1);
    const again = w.open(best);
    await w.clock.advance(2000);
    assert.equal(again.last.result.cached, true);
    assert.deepEqual(again.last.result.card, p.last.result.card, "the session cache keeps the card");
    assert.equal(LM.calls.filter(([n]) => n === "prompt").length, 1);
    // A model that isn't downloaded: the rules write it, and create() is never called.
    const idle = fakeLanguageModel({ availability: "downloadable", reply: ITALIAN_REPLY });
    const v = worker(normal, {}, false, { LanguageModel: idle }), r = v.open(best);
    await v.clock.advance(0);
    assert.equal(r.last.result.card.source, "rules");
    assert.equal(idle.calls.some(([n]) => n === "create"), false);
  });
  test("Worker path: Nano's base session is warmed up when the ask starts, while Queen thinks, and getPrefs says the worker formats", async () => {
    const LM = fakeLanguageModel({ reply: ITALIAN_REPLY, extension: true });
    const slow = (record, clock) => record.init.method === "POST" ? start() : stream(record, clock, { chunks: [[15000, answer(record.url)], [15001]] });
    const w = worker(slow, {}, false, { LanguageModel: LM });
    assert.equal((await w.message({ type: "getPrefs" })).workerFormats, true);
    const p = w.open(best);
    await w.clock.advance(1000);
    assert.deepEqual(LM.calls.map(([n]) => n), ["availability", "create"], "loading before Queen answers");
    assert.equal(p.responses.some((m) => m.result), false);
    await w.clock.advance(15000);
    assert.equal(p.last.result.card.source, "nano");
    assert.deepEqual(LM.calls.map(([n]) => n), ["availability", "create", "availability", "clone", "prompt", "destroy"]);
  });
  test("Worker path: a model that never answers gives the rules' card at the 6 s limit", async () => {
    const w = worker(normal, {}, false, { LanguageModel: fakeLanguageModel({ hang: true }) });
    const p = w.open(best);
    await w.clock.advance(5000);
    assert.equal(p.last.status, "tidying");
    await w.clock.advance(1000);
    assert.equal(p.last.result.card.source, "rules");
    assert.match(p.last.result.card.idea, /^Black's strategic task/);
  });
  test("Content path: without LanguageModel in the worker the result has no card, and the guard message checks the content script's card", async () => {
    const token = "hf_SavedToken1234567890";
    const w = worker(normal, { token });
    const p = w.open(best);
    await w.clock.advance(0);
    assert.equal(p.responses.some((m) => m.status === "tidying"), false);
    assert.equal("card" in p.last.result, false);
    assert.deepEqual(p.last.result.promising, []);
    const card = { source: "nano", why: ["Fine.", "White keeps SavedToken1234567890."], idea: "", played: null, others: [] };
    const guarded = await w.message({ type: "guard", result: { analysis: "Fine.", evaluationText: null, criticalLine: null, card } });
    assert.deepEqual(JSON.parse(JSON.stringify(guarded.card.why)), ["Fine."]);
    assert.equal(await w.message({ type: "guard", result: { card: { ...card, why: "x" } } }), null);
    const other = await new Promise((resolve) => {
      w.chrome.runtime.onMessage.emit({ type: "guard", result: { card } }, { id: "other", frameId: 0, url: "https://lichess.org/" }, resolve);
      setImmediate(() => resolve("ignored"));
    });
    assert.equal(other, "ignored", "only this extension's top-frame content scripts may ask");
  });
  test("Custom origin grants and token consent are checked independently, and other uses the other server", async () => {
    const origin = "https://queentest.hf.space";
    const prefs = { primary: "custom", custom: { origin, api: "boneyland" }, token: "hf_fictionalToken" };
    const w = worker(normal, { ...prefs }, true);
    const p = w.open(best);
    await w.clock.advance(0);
    assert.equal(p.last.result.server, "custom");
    assert.deepEqual(w.grants, [origin + "/*"]);
    assert.equal(w.output[0].url.split("/gradio")[0], origin);
    assert.equal(w.output[0].init.headers.Authorization, undefined);
    const other = w.open({ ...best, fresh: true, prefer: "other" });
    await w.clock.advance(2000);
    assert.equal(other.last.result.server, "boneyland");
    assert.equal(w.output[2].init.headers.Authorization, "Bearer " + prefs.token);
    const permitted = worker(normal, { ...prefs, tokenFor: [origin] }, true);
    permitted.open(best);
    await permitted.clock.advance(0);
    assert.equal(permitted.output[0].init.headers.Authorization, "Bearer " + prefs.token);
    const absent = worker(normal, { ...prefs, tokenFor: [origin] }, false);
    const fallback = absent.open(best);
    await absent.clock.advance(0);
    assert.equal(fallback.last.result.server, "boneyland");
    assert(absent.output.every((r) => !r.url.startsWith(origin)));
  });
}

module.exports = { runWorkerTests };
