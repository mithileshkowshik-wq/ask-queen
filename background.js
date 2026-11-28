if (typeof importScripts === "function") importScripts("content/chess.js", "content/format.js");

const chess = globalThis.AQChess, format = globalThis.AQFormat;
const DEFAULT_SEED = 20260823;
const BUILTINS = {
  boneyland: "https://boneyland-queen-pawn-8.hf.space",
  "hugging-apps": "https://hugging-apps-queen-pawn-8.hf.space",
};
const TRANSIENT = new Set(["unreachable", "asleep", "timeout"]);
const CODES = {
  quota: "The provider reported that its free GPU quota was exhausted.",
  token_rejected: "The provider rejected the Hugging Face credentials.",
  unreachable: "The server could not be reached or closed the response stream.",
  asleep: "The server is sleeping, building, or temporarily unavailable.",
  timeout: "The server did not respond within the time limit.",
  busy: "The server queue is full or rate limited.",
  illegal_position: "The position or move list could not be used.",
  bad_request: "The move to answer is not legal in that position.",
  game_over: "The position has no further moves.",
  bad_response: "The server's format changed. Check for an update.",
  cancelled: "The request was cancelled.",
  extension_reloaded: "The extension was reloaded.",
  all_unavailable: "The primary and backup servers were unavailable.",
};
const failure = (code) => Object.assign(new Error(CODES[code]), { code });
const ANSWER_CAP = 200, ANSWER_TTL = 30 * 24 * 3600 * 1000; // saved answers: how many, and for how long

// A 401/403 only means our token was refused when we sent one; otherwise the Space itself is unusable (transient).
function classify(status, detail = "", sentToken = false) {
  if (/quota|zero.?gpu.*(?:exhaust|limit)/i.test(detail)) return "quota";
  const refused = status === 401 || status === 403;
  if (sentToken && (refused || /(?:invalid|reject|missing|expired).{0,25}(?:token|credential)|unauthori[sz]ed/i.test(detail)))
    return "token_rejected";
  if (refused) return "unreachable";
  if (/game (?:is (?:already )?)?over|no legal moves|checkmate|stalemate/i.test(detail)) return "game_over";
  if (/illegal (?:position|move|san|fen)|invalid (?:position|move|san|fen)|could not (?:parse|apply).*move/i.test(detail))
    return "illegal_position";
  if (status === 429 || /queue.{0,20}full|queue at capacity/i.test(detail)) return "busy";
  if (status === 503 || /<(?:!doctype\s+html|html\b)|space.{0,30}(?:sleep|build|start)/i.test(detail)) return "asleep";
  if (status === 404 || status >= 500 || !status) return "unreachable";
  return "bad_response";
}

function fallbackError(first, last) {
  return TRANSIENT.has(last) && first !== last ? "all_unavailable" : last;
}

// Decode incrementally, dispatching SSE records after the blank line (or at EOF).
function createSseParser() {
  const decoder = new TextDecoder();
  let buffer = "", event = "", data = [];
  function split(chunk, eof = false) {
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: !eof });
    if (buffer.length > 2_000_000) throw failure("bad_response");
    const records = [];
    function dispatch() {
      if (data.length) records.push({ event: event || "message", data: data.join("\n") });
      event = "";
      data = [];
    }
    const lines = buffer.split(/\r\n|\n|\r(?!$)/);
    buffer = lines.pop();
    if (eof && buffer) lines.push(buffer.replace(/\r$/, ""));
    for (const line of lines) {
      if (!line) dispatch();
      else if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (eof) dispatch();
    return records;
  }
  return { push: split, finish: () => split(new Uint8Array(), true) };
}

// Provider prose to plain text: drop well-formed markup (a lone "a<b" stays), the model's section labels and the
// structured lines shown elsewhere, write "4. Nxe5" as "4.Nxe5" mid-sentence, and name the sides.
function plainAnalysis(text, side) {
  const player = side === "w" ? "White" : "Black";
  const opponent = side === "w" ? "Black" : "White";
  return text
    // Linear on hostile input: an opener's attributes stop at the next "<", and an unclosed comment runs to the end
    // (as in a browser), so no failed match rescans the rest of the text.
    .replace(/<(svg|script|style|iframe)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
    .replace(/<!--[\s\S]*?(?:-->|$)|<\/?[a-z][^<>]*>/gi, "")
    .replace(/^\s*ANALYSIS:\s*/i, "")
    .replace(/^(?:BEST_MOVE|CRITICAL_LINE|PROMISING_MOVES|EVALUATION):.*$/gm, "")
    .replace(/(\S[ \t]+|\()(\d+\.(?:\.\.)?)[ \t]+(?=(?:O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8])\b)/g, "$1$2")
    .replace(/\bthe (player|opponent)\b/gi, (_, role) => role.toLowerCase() === "player" ? player : opponent)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// The last step before anything reaches a content script: remove the saved token and anything token-shaped from
// every string, also when Markdown marks (*, _, `, ~) are wedged between its characters.
// The saved token may be split by whitespace and paragraph breaks as well (the renderer joins adjacent text); a
// generic hf_ run only by Markdown marks, so ordinary prose after a stray "hf_" is never swallowed.
const GAP = "[*_`~]*", SPACED = "[\\s*_`~]*";
const deep = (value, fn) => typeof value === "string" ? fn(value) : Array.isArray(value) ? value.map((v) => deep(v, fn)) :
  value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deep(v, fn)])) : value;
const invisible = (value) => deep(value, (s) => s.replace(/[\p{Cf}\u00AD]/gu, ""));
function scrub(value, token) {
  return deep(value, (s) => {
    if (token) s = s.replace(new RegExp(token.split("").join(SPACED), "g"), "[token removed]");
    return s.replace(new RegExp(`h${GAP}f${GAP}_(?:${GAP}[A-Za-z0-9]){8,}`, "g"), "[token removed]");
  });
}
// Last line of defence, on a canonical form: letters and digits only, case-sensitive. The panel never adds or recases
// a letter; it only drops characters: markup, <PIECE_…> tags and line-leading list numbers (shown as list markers),
// and move numbers in a bare critical line. So each string is checked as written and with those dropped. No displayed
// field, and not the fields joined in display order, may contain any 8 characters in a row of the token's body (nor a
// long hf_ run). A field that does is replaced; a split across fields clears them all.
// The answer card's strings count as displayed fields too: one that leaks is dropped, and a card left with no "why"
// bullet becomes null.
const SHOWN = ["evaluationText", "criticalLine", "analysis"];
const cardTexts = (card) => card ? [card.played?.reason, ...card.why, card.idea, ...card.others.map((o) => o.reason)] : [];
const views = (s) => [s, s.replace(/<\/?(?:PIECE|SQUARE)_[^>\s]*>/g, "").split(/\r?\n/)
  .map((line) => line.replace(/^\s*\d{1,4}[.)]\s+(?=\S)/, "")).join("\n"), s.replace(/\d+\.(?:\.\.)?\s*/g, "")];
function guard(result, token) {
  const alnum = (s) => s.replace(/[^A-Za-z0-9]/g, "");
  const body = token ? alnum(token.replace(/^hf_/, "")) : "";
  const runs = body.length >= 8 ? Array.from({ length: body.length - 7 }, (_, i) => body.slice(i, i + 8)) : [];
  const leaks = (s) => views(s || "").some((v) => runs.some((run) => alnum(v).includes(run)) ||
    /hf_[A-Za-z0-9]{24,}/.test(v.replace(/[\s*`~]/g, "")));
  const texts = [...SHOWN.map((key) => result[key]), ...cardTexts(result.card)];
  if (!leaks(texts.join("\n"))) return result;
  const one = texts.some(leaks);
  const bad = (s) => s != null && s !== "" && (!one || leaks(s));
  const out = { ...result, ...Object.fromEntries(SHOWN.filter((key) => bad(result[key])).map((key) => [key, "[redacted]"])) };
  if (result.card) {
    const { card } = result, clean = (o) => o && (bad(o.reason) ? { ...o, reason: "" } : o);
    const why = card.why.filter((s) => !bad(s));
    out.card = why.length ? { ...card, why, idea: bad(card.idea) ? "" : card.idea, played: clean(card.played), others: card.others.map(clean) } : null;
  }
  return out;
}

// A card the content script wrote (with its own window's LanguageModel, when the worker has none) passes the same
// scrub and guard here, with the saved token, before the panel shows it. Only the displayed fields cross.
const GUARD_CAPS = { evaluationText: 2100, criticalLine: 4000, analysis: 20000 };
function guardFields(fields, token) {
  if (!fields || typeof fields !== "object" || Array.isArray(fields) ||
      Object.keys(fields).some((k) => k !== "card" && !Object.hasOwn(GUARD_CAPS, k)) ||
      Object.entries(GUARD_CAPS).some(([k, max]) => fields[k] != null && (typeof fields[k] !== "string" || fields[k].length > max)) ||
      !format.validCard(fields.card ?? null)) return null;
  const picked = { ...Object.fromEntries(Object.keys(GUARD_CAPS).map((k) => [k, fields[k] ?? null])), card: fields.card ?? null };
  return guard(scrub(picked, token), token);
}

function proseMove(text) {
  const anchors = /\bbest move\s*(?:is\s+|:\s*)|\bclearly\s+/gi;
  for (const match of text.matchAll(anchors)) {
    const tail = text.slice(match.index + match[0].length);
    const candidate = /^(?:[*_`"“]+\s*)?(?:\d+\.(?:\.\.)?\s*)?(?:[*_`"“]+\s*)?([^\s,.;:()\[\]*_`"”]+)/.exec(tail)?.[1];
    if (chess.isStrictSan(candidate)) return candidate;
  }
  return null;
}

const ANALYSIS_CAP = 20000; // characters of provider prose kept; the recordings are under 4,000
// The recordings' evaluation sentence and critical line are under 300 characters; longer ones are dropped, not cut.
const EVAL_CAP = 2000, LINE_CAP = 4000;
function normalized(out, api, req, server, seconds, token) {
  // Every provider string is capped before any regex work, so a 2 MB reply can't hold up the worker.
  // Arrays over 512 entries (real lines are under 50 plies) are dropped, not walked or cut.
  const capped = (v) => typeof v === "string" ? v.slice(0, ANALYSIS_CAP) : Array.isArray(v) ? (v.length > 512 ? null : v.map(capped)) :
    v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, capped(x)])) : v;
  out = invisible(capped(out)); // zero-width, word-joiner, BOM and soft-hyphen characters can't hide anything
  const raw = Array.isArray(out) && (api === "boneyland" ? out[0] :
    out[3] && typeof out[3] === "object" && { ...out[3], analysis: out[2] });
  const pos = chess.parseFen(raw?.fen);
  const ev = raw?.evaluation;
  if (!raw || typeof raw.analysis !== "string" || !pos ||
      (raw.best_move_san !== null && typeof raw.best_move_san !== "string") ||
      !(ev == null || typeof ev === "string" || Number.isFinite(ev))) throw failure("bad_response");
  const analysis = plainAnalysis(raw.analysis.slice(0, ANALYSIS_CAP), pos.side);
  // Only this provider's own legality-checked step may confirm a prose move (§4.5).
  const lineUci = api === "boneyland" ? (Array.isArray(raw.critical_line_uci) ? raw.critical_line_uci[0] : undefined)
    : raw.critical_line && typeof raw.critical_line === "object" ? raw.critical_line.legal_steps?.[0]?.uci : undefined;
  const moveSource = typeof raw.move_source === "string" && /^[a-z_]{1,40}$/.test(raw.move_source) ? raw.move_source : "";
  // A move is shown only when it replays legally from Queen's own position: an illegal structured move falls back to
  // the prose, and an illegal prose move isn't shown at all.
  const legal = (san) => chess.isStrictSan(san) && !!chess.replay(raw.fen, [san]);
  const prose = proseMove(analysis);
  let best = null, suggestion = null;
  if (["best_move", "critical_line"].includes(moveSource) && legal(raw.best_move_san)) {
    const uci = [raw.best_move_uci, lineUci].find((u) => chess.sanMatchesUci(raw.best_move_san, u, raw.fen));
    best = { san: raw.best_move_san, uci: uci ?? null, source: "structured" };
  } else if (legal(prose) && chess.sanMatchesUci(prose, lineUci, raw.fen)) {
    best = { san: prose, uci: lineUci, source: "prose_verified" };
  } else if (legal(prose)) suggestion = { san: prose, source: "prose_unverified" };

  // The model's EVALUATION sentence: boneyland's evaluation field, else (hugging-apps) the EVALUATION line of the
  // prose. After player/opponent → White/Black it must name a side; an "equal" sentence is shown as equal for both,
  // anything else is dropped. A bare number has no known sign convention (no recording has one), so it gets no row.
  const sentence = typeof ev === "string" ? ev : ev == null ? /^EVALUATION:[ \t]*(.+)$/m.exec(raw.analysis)?.[1] : null;
  const said = sentence && sentence.length <= EVAL_CAP ? plainAnalysis(sentence, pos.side) : "";
  const evaluation = Number.isFinite(ev) ? ev : null;
  const evaluationText = !said ? null : /\b(?:White|Black)\b/.test(said) ? said :
    /\b(?:equal|balanced|level|even)\b/i.test(said) ? "Equal for White and Black: " + said : null;
  const suppliedLine = Array.isArray(raw.critical_line_san) ? raw.critical_line_san.join(" ") : raw.critical_line_san;
  const line = typeof suppliedLine === "string"
    ? (suppliedLine.length > LINE_CAP ? "" : suppliedLine).replace(/\d+\.(?:\.\.)?/g, " ").trim().split(/\s+/).filter(Boolean)
    : Array.isArray(raw.critical_line?.legal_steps) ? raw.critical_line.legal_steps.map((step) => step?.san) : [];
  // The line must replay legally from Queen's position. It is cut at the first illegal ply only when it still starts
  // with the best move; otherwise it is dropped.
  const plies = line.join(" ").length <= LINE_CAP ? line : [];
  let n = 0;
  for (let at = raw.fen; n < plies.length && (at = chess.isStrictSan(plies[n]) && chess.replay(at, [plies[n]])); n++);
  const shown = n === plies.length || (best && chess.sameMove(plies[0], best.san)) ? plies.slice(0, n) : [];
  const criticalLine = shown.length
    ? shown.map((san, i) => i && (i + (pos.side === "b")) % 2 ? san : chess.moveLabel(san, raw.fen, i)).join(" ") : null;
  // A replayed line gives the exact position Queen should have analysed, rights and en passant included. A reply's
  // line already ends with the played move, so this is fen', and the snapshot (the board after that move) is checked
  // as for Best. A checked answer's raw.fen is fen', so the move and line replays above are against fen' too.
  const asked = typeof req.moves === "string" && req.moves ? req.moves.split(" ") : [];
  const expected = chess.replay(req.fen, asked); // with no moves: the request root itself, compared field by field
  const same = (a, b) => a.split(" ").slice(0, 4).join(" ") === b.split(" ").slice(0, 4).join(" ");
  // With an exact site FEN the snapshot also carries its rights: a move line must not widen them.
  const { castle } = req.snapshot;
  const positionOk = !!expected && same(raw.fen, expected) && (req.mode !== "explain" ? chess.verifyBest(raw.fen, req.snapshot) :
    pos.side !== req.snapshot.side && chess.verifyExplain(raw.fen, req.snapshot.placement, req.played) &&
    (castle === undefined || [...castle.replace("-", "")].every((right) => pos.castle.includes(right))));
  // The answer card's rule-made parts (docs/output-format.md): Queen's own candidate list, legal here, and its estimate.
  const promising = format.candidates(/^PROMISING_MOVES:[ \t]*(.+)$/m.exec(raw.analysis)?.[1], raw.fen, best?.san);
  // A reply is a Best result for fen' (exact, clocks included, once checked; else what Queen said, for the mismatch
  // text) that names the move it answers.
  const reply = req.mode === "reply" ? { replyTo: req.played } : {};
  return guard(scrub({ server, seconds, cached: false, fen: reply.replyTo && positionOk ? expected : raw.fen, analysis, best,
    suggestion, evaluation, evaluationText, criticalLine, truncated: raw.finish_reason === "length", moveSource,
    positionCheck: positionOk ? "ok" : "mismatch", played: req.mode === "explain" ? req.played : null, promising,
    estimate: format.estimate(evaluationText), ...reply }, token), token);
}

const ALLOWED_KEYS = new Set(["type", "mode", "fen", "moves", "played", "snapshot", "fresh", "prefer"]);
function wellFormed(req) {
  if (!req || typeof req !== "object" || Array.isArray(req) || req.type !== "ask" || Object.keys(req).some((key) => !ALLOWED_KEYS.has(key)) ||
      !["explain", "best", "reply"].includes(req.mode) || typeof req.fresh !== "boolean" ||
      (req.prefer !== undefined && (req.prefer !== "other" || !req.fresh)) ||
      typeof req.moves !== "string" || req.moves.length > 12000) return false;
  if (req.mode === "best" ? req.played !== null : !chess.isStrictSan(req.played) || req.played.length > 20) return false;
  const root = chess.parseFen(req.fen);
  const snapshot = req.snapshot;
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return false;
  const keys = Object.keys(snapshot).sort().join(), rights = keys === "castle,ep,placement,side";
  if (!root || !(rights || keys === "placement,side") || !["w", "b"].includes(snapshot.side) ||
      typeof snapshot.placement !== "string" || snapshot.placement.length > 80 ||
      (rights && !(typeof snapshot.castle === "string" && /^(?:-|K?Q?k?q?)$/.test(snapshot.castle) && snapshot.castle &&
        typeof snapshot.ep === "string" && /^(?:-|[a-h][36])$/.test(snapshot.ep)))) return false;
  const placement = chess.parseFen(snapshot.placement + " w - - 0 1")?.placement;
  if (!chess.isPlausibleBoard(root.placement).ok || !chess.isPlausibleBoard(placement).ok) return false;
  const moves = req.moves ? req.moves.split(" ") : [];
  return moves.length <= 600 && moves.every((m) => m.length <= 20 && chess.isStrictSan(m));
}

// null for a usable ask, else its error code. A reply ask is shaped like an explain ask (fen and moves before the
// played move, the snapshot after it). Its played move must replay (else bad_request) and leave a move to find (else
// game_over, with no request).
function askError(req) {
  if (!wellFormed(req)) return "illegal_position";
  const before = chess.replay(req.fen, req.moves ? req.moves.split(" ") : []);
  const after = before && (req.mode === "best" ? before : chess.replay(before, [req.played]));
  if (before && !after && req.mode === "reply") return "bad_request";
  // The full replay of the line (and the played move) must land on the click-time snapshot.
  const [placement, side] = after?.split(" ") ?? [];
  if (placement !== req.snapshot.placement || side !== req.snapshot.side) return "illegal_position";
  return req.mode === "reply" && !chess.legalMoves(after).length ? "game_over" : null;
}
const validAsk = (req) => !askError(req);

function customOrigin(value) {
  return typeof value === "string" && /^https:\/\/[a-z0-9-]+\.hf\.space$/.test(value) ? value : null;
}

async function getServers(req, lastServer, tokenState) {
  const { primary, custom, token, tokenFor } = tokenState;
  const origin = customOrigin(custom?.origin);
  const hasCustom = origin && Object.hasOwn(BUILTINS, custom?.api) &&
    await chrome.permissions.contains({ origins: [origin + "/*"] });
  const first = primary === "custom" && hasCustom ? "custom" : primary === "hugging-apps" ? primary : "boneyland";
  const second = first === "boneyland" ? "hugging-apps" : "boneyland";
  const order = req.prefer === "other" && (lastServer || first) === first ? [second, first] : [first, second];
  return order.map((name) => {
    const base = name === "custom" ? origin : BUILTINS[name];
    return { name, base, api: name === "custom" ? custom.api : name,
      token: typeof token === "string" && /^hf_[A-Za-z0-9]+$/.test(token) &&
        (name !== "custom" || (Array.isArray(tokenFor) && tokenFor.includes(base))) ? token : null };
  });
}

// Retry-After is delta seconds or an HTTP date. Waits are capped at RETRY_CAP seconds, the same cap the panel's
// countdown uses, so the worker's cooldown and the panel's button always end together.
const RETRY_CAP = 600;
function retryAfter(value) {
  const s = /^\s*\d+\s*$/.test(value || "") ? +value : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  return s > 0 ? Math.min(s, RETRY_CAP) : undefined;
}

async function requireResponse(res, sentToken) {
  const html = /(?:text\/html|application\/xhtml)/i.test(res.headers.get("content-type") || "");
  if (!res.ok) {
    const err = failure(classify(res.status, await res.text(), sentToken));
    if (res.status === 429 || res.status === 503) err.retryAfter = retryAfter(res.headers.get("retry-after"));
    throw err;
  }
  if (html) throw failure("asleep");
}

async function callSpace(space, req, seed, onWaiting, signal) {
  const ctrl = new AbortController();
  const cancel = () => ctrl.abort(signal.reason);
  if (signal.aborted) cancel();
  signal.addEventListener("abort", cancel, { once: true });
  let deadline;
  const arm = (ms) => {
    clearTimeout(deadline);
    deadline = setTimeout(() => ctrl.abort(failure("timeout")), ms);
  };
  const headers = { "Content-Type": "application/json" };
  if (space.token) headers.Authorization = "Bearer " + space.token;
  const init = { headers, signal: ctrl.signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" };
  const api = space.api === "boneyland" ? "analyse_position" : "analyze";
  const url = space.base + "/gradio_api/call/" + api;
  const data = [req.fen, req.moves, 2048, 0.6, seed];
  if (space.api === "hugging-apps") data.push("Analyze the position carefully and find the best move for player.");
  let accepted = false;
  try {
    arm(20000);
    const start = await fetch(url, { ...init, method: "POST", body: JSON.stringify({ data }) });
    await requireResponse(start, !!space.token);
    const text = await start.text();
    if (/^\s*<(?:!doctype\s+html|html\b)/i.test(text)) throw failure("asleep");
    let id;
    try { id = JSON.parse(text)?.event_id; } catch {}
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || /\s/.test(id)) throw failure("bad_response");
    accepted = true;
    onWaiting();
    arm(45000);
    const res = await fetch(url + "/" + id, init);
    await requireResponse(res, !!space.token);
    if (!res.body) throw failure("unreachable");
    const reader = res.body.getReader();
    const parser = createSseParser();
    for (;;) {
      const { value, done } = await reader.read();
      if (value?.byteLength) arm(45000);
      for (const record of done ? parser.finish() : parser.push(value)) {
        if (record.event === "error") throw failure(classify(0, record.data, !!space.token));
        if (record.event === "complete") {
          try { return JSON.parse(record.data); } catch { throw failure("bad_response"); }
        }
      }
      if (done) throw failure("unreachable");
    }
  } catch (err) {
    const out = ctrl.signal.aborted ? ctrl.signal.reason : err.code && Object.hasOwn(CODES, err.code) ? err : failure("unreachable");
    // Once the Space has the job (an event_id), a lost stream or a timeout may leave its GPU still working on it, so
    // the backup isn't asked as well: the user can ask again. A clear rejection (asleep, quota, busy) is not marked.
    if (accepted && ["unreachable", "timeout"].includes(out?.code)) out.accepted = true;
    throw out;
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", cancel);
    if (!ctrl.signal.aborted) ctrl.abort();
  }
}

function startExtension() {
  const protect = () => chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  const protectedStorage = protect();
  chrome.runtime.onInstalled.addListener(protect);

  // Completed answers (scrubbed and guarded, so without the token) live in storage.local under "answers", as
  // [key, { result, time }] pairs, least recently used first: loaded once on demand, then written through. A storage
  // error means no saved answers, never a failed ask.
  let answers = null;
  const live = (hit) => Date.now() - hit?.time < ANSWER_TTL;
  const loadAnswers = () => answers ??= protectedStorage.then(() => chrome.storage.local.get("answers"))
    .then(({ answers: list }) => new Map((Array.isArray(list) ? list : []).filter((entry) => Array.isArray(entry) &&
      typeof entry[0] === "string" && entry[1]?.result && live(entry[1]))), () => new Map());
  const saveAnswers = (map) => chrome.storage.local.set({ answers: [...map] }).catch(() => {
    map.clear();
    return chrome.storage.local.set({ answers: [] }).catch(() => {});
  });
  const clearAnswers = () => {
    answers = Promise.resolve(new Map());
    return chrome.storage.local.set({ answers: [] }).catch(() => {});
  };

  const cooldowns = new Map();
  const lastServer = new Map();
  // Tabs whose last ask ended in quota. Memory only: after a worker restart they just don't hear of a new token.
  const quotaTabs = new Set();
  let settingsVersion = 0, active = null, lastStart = -Infinity, lastSeed = DEFAULT_SEED;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && ["token", "primary", "custom", "tokenFor"].some((key) => key in changes)) {
      // New settings (a token for a quota, another server) are a fresh start: no saved answers, no cooldowns.
      void clearAnswers();
      cooldowns.clear();
      settingsVersion++;
    }
    // A valid token was saved: each tab stopped by the quota may ask again (its panel re-asks only if it still shows
    // that error). Messaging a tab needs no permission.
    if (area === "local" && /^hf_[A-Za-z0-9]+$/.test(changes.token?.newValue)) {
      for (const tab of quotaTabs) chrome.tabs.sendMessage(tab, { type: "tokenSaved" }).catch(() => {});
      quotaTabs.clear();
    }
  });

  function senderAllowed(sender) {
    return sender?.id === chrome.runtime.id && sender.frameId === 0 &&
      /^https:\/\/(?:www\.chess\.com|lichess\.org)\//.test(sender.url || "");
  }
  // This extension's own pages (the settings page); never a content script, whose sender URL is the site's.
  function pageAllowed(sender) {
    return sender?.id === chrome.runtime.id && !!sender.url?.startsWith("chrome-extension://" + chrome.runtime.id + "/");
  }
  function send(client, data) {
    // Every ask ends here with a result or an error, so this is where a tab joins or leaves the quota tabs.
    if ((data.result || data.error) && Number.isInteger(client.tab)) {
      if (data.error?.code === "quota") quotaTabs.add(client.tab);
      else quotaTabs.delete(client.tab);
    }
    try { client.port.postMessage(data); } catch {}
  }
  function report(job, status, server = job.server) {
    job.status = { status, server };
    for (const client of job.clients) send(client, job.status);
  }
  function keepResult(job, result) {
    for (const client of job.clients) {
      if (lastServer.size >= 64) lastServer.delete(lastServer.keys().next().value);
      lastServer.set(client.tab, result.server);
      send(client, { result });
    }
  }

  async function run(job) {
    const { req, ctrl, last } = job;
    const signal = ctrl.signal;
    const overall = setTimeout(() => ctrl.abort(failure("timeout")), 150000);
    const keepalive = setInterval(() => {
      for (const client of job.clients) send(client, { status: "keepalive", server: job.server });
    }, 20000);
    const waiting = setTimeout(() => report(job, "still_waiting"), 60000);
    const started = Date.now();
    try {
      await protectedStorage;
      const version = settingsVersion;
      const settings = await chrome.storage.local.get(["primary", "custom", "token", "tokenFor"]);
      const saved = /^hf_[A-Za-z0-9]+$/.test(settings.token) ? settings.token : null;
      const servers = await getServers(req, last, settings);
      job.server = servers[0].name;
      signal.throwIfAborted();
      const key = JSON.stringify([job.key, servers.map(({ name, base, api }) => [name, base, api])]);
      const loaded = await loadAnswers();
      signal.throwIfAborted();
      const cache = version === settingsVersion ? loaded : new Map(); // cleared meanwhile: don't write the old ones back
      const hit = cache.get(key);
      if (hit) cache.delete(key);
      if (!req.fresh && live(hit)) {
        cache.set(key, hit);
        void saveAnswers(cache);
        // Guarded again with today's token, in case it changed while the worker wasn't listening.
        keepResult(job, { ...guard(scrub(hit.result, saved), saved), cached: true });
        return;
      }
      if (hit) void saveAnswers(cache);
      // Where the worker writes the card, Nano's base session loads now, while Queen thinks (AQFormat.warm).
      if (typeof LanguageModel !== "undefined") void format.warm(LanguageModel);
      // A server that sent Retry-After rests that long for every ask and tab. A resting primary with a code that
      // allows no fallback (busy, quota) answers at once, without a request.
      const resting = (space) => {
        const rest = cooldowns.get(space.base);
        return rest && rest.until > Date.now() ? Object.assign(failure(rest.code), { retryAfter: Math.ceil((rest.until - Date.now()) / 1000) }) : null;
      };
      const held = resting(servers[0]);
      if (held && !TRANSIENT.has(held.code)) throw held;
      const delay = 2000 - (Date.now() - lastStart);
      if (delay > 0) await new Promise((resolve) => {
        const timer = setTimeout(resolve, delay);
        signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
      });
      signal.throwIfAborted();
      lastStart = Date.now();
      let seed = DEFAULT_SEED;
      if (req.fresh) {
        do { seed = crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff; }
        while (seed === lastSeed || seed === DEFAULT_SEED);
        lastSeed = seed;
      }
      let first;
      for (const [i, space] of servers.entries()) {
        job.server = space.name;
        try {
          const rest = resting(space);
          if (rest) throw rest;
          report(job, i ? "backup" : "connecting");
          const out = await callSpace(space, req, seed, () => { if (!i) report(job, "waiting"); }, signal);
          signal.throwIfAborted();
          let result = normalized(out, space.api, req, space.name, (Date.now() - started) / 1000, saved);
          // Where Chrome exposes its built-in model to this worker, the card is written here, within 6 s, and guarded
          // with the token. Otherwise the result goes without a card and the content script writes it (AQ.tidy).
          if (typeof LanguageModel !== "undefined") {
            report(job, "tidying");
            result = await format.tidy(result, { languageModel: LanguageModel, timeoutMs: 6000, signal,
              guard: (r) => guard(scrub(r, saved), saved) });
            signal.throwIfAborted();
          }
          if (!req.fresh && result.positionCheck === "ok" && version === settingsVersion) {
            cache.set(key, { result, time: Date.now() });
            while (cache.size > ANSWER_CAP) cache.delete(cache.keys().next().value);
            void saveAnswers(cache);
          }
          keepResult(job, result);
          // Answers so far, for the panel's one-time rating prompt (getPrefs.askRating). Never sent anywhere.
          if (result.positionCheck === "ok") void chrome.storage.local.get("answered").then(({ answered }) =>
            chrome.storage.local.set({ answered: (Number.isSafeInteger(answered) && answered > 0 ? answered : 0) + 1 })).catch(() => {});
          return;
        } catch (err) {
          signal.throwIfAborted();
          if (err.retryAfter && !resting(space)) cooldowns.set(space.base, { code: err.code, until: Date.now() + err.retryAfter * 1000 });
          if (i) {
            const code = fallbackError(first.code, err.code);
            const wait = Math.max(err.retryAfter || 0, first.retryAfter || 0) || undefined;
            throw code === err.code ? Object.assign(err, { retryAfter: wait }) : Object.assign(failure(code), { retryAfter: wait });
          }
          if (!TRANSIENT.has(err.code) || err.accepted) throw err;
          first = err;
        }
      }
    } catch (err) {
      const code = Object.hasOwn(CODES, err?.code) ? err.code : "bad_response";
      const retry = err?.code === code && err.retryAfter ? { retryAfter: err.retryAfter } : {};
      // The server that failed last becomes the tab's "last server", so "Try the other server" picks the other one.
      for (const client of job.clients) {
        if (job.server && job.server !== "") lastServer.set(client.tab, job.server);
        send(client, { error: { code, detail: CODES[code], server: job.server, ...retry } });
      }
    } finally {
      clearTimeout(overall);
      clearInterval(keepalive);
      clearTimeout(waiting);
      if (active === job) active = null;
    }
  }

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "queen" || !senderAllowed(port.sender)) { port.disconnect(); return; }
    const client = { port, tab: port.sender.tab?.id };
    let job, used = false;
    port.onDisconnect.addListener(() => {
      if (!job) return;
      job.clients.delete(client);
      if (!job.clients.size) job.ctrl.abort(failure("cancelled"));
    });
    port.onMessage.addListener((req) => {
      if (used) return;
      used = true;
      const code = askError(req);
      if (code) { send(client, { error: { code, detail: CODES[code] } }); return; }
      // The panel passes SAN as the page shows it ("Qh4#"); the Space gets it without check and annotation marks.
      // A reply asks Queen's best move after the played move, so the Space's line gains that move.
      const line = req.moves ? req.moves.split(" ").map(chess.stripSan) : [];
      const played = req.played && chess.stripSan(req.played);
      req = { ...req, moves: (req.mode === "reply" ? [...line, played] : line).join(" "), played };
      const last = lastServer.get(client.tab);
      const { placement, side, castle = null, ep = null } = req.snapshot;
      const key = JSON.stringify([req.mode, req.fen, req.moves, req.played, placement, side, castle, ep, req.prefer ? last ?? true : null]);
      if (active && !active.ctrl.signal.aborted) {
        if (active.key === key && active.req.fresh === req.fresh) {
          job = active;
          job.clients.add(client);
          if (job.status) send(client, job.status);
        } else send(client, { error: { code: "busy", detail: "Another tab is already asking Queen.", reason: "other_tab" } });
        return;
      }
      job = active = { req, key, last, ctrl: new AbortController(), clients: new Set([client]), server: "boneyland" };
      void run(job);
    });
  });

  chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
  // Alt+Q (manifest "commands"): ask the tab's panel to open. No tabs permission is needed to message a tab.
  chrome.commands?.onCommand.addListener((command, tab) => {
    if (command === "open-panel" && Number.isInteger(tab?.id) && tab.id >= 0)
      chrome.tabs.sendMessage(tab.id, { type: "openPanel" }).catch(() => {});
  });
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    const types = senderAllowed(sender) ? ["getPrefs", "setPrefs", "openOptions", "guard"] :
      pageAllowed(sender) ? ["answerCount", "clearAnswers"] : [];
    if (!types.includes(msg?.type)) return;
    (async () => {
      await protectedStorage;
      if (msg.type === "answerCount") return { count: [...(await loadAnswers()).values()].filter(live).length };
      if (msg.type === "clearAnswers") {
        const cleared = [...(await loadAnswers()).values()].filter(live).length;
        await clearAnswers();
        return { ok: true, cleared };
      }
      if (msg.type === "openOptions") return msg.hash === "token" ? void chrome.tabs.create({ url: chrome.runtime.getURL("options.html#token") }) : chrome.runtime.openOptionsPage(); // openOptionsPage takes no hash
      if (msg.type === "guard") {
        const { token } = await chrome.storage.local.get("token");
        return guardFields(msg.result, /^hf_[A-Za-z0-9]+$/.test(token) ? token : null);
      }
      if (msg.type === "getPrefs") {
        // guessFirst and glossary are written only by the Settings page; both are on unless switched off there.
        const { dock, firstUseSeen, answered, ratingSeen, guessFirst, glossary } =
          await chrome.storage.local.get(["dock", "firstUseSeen", "answered", "ratingSeen", "guessFirst", "glossary"]);
        // The key the user actually bound to "open-panel" in chrome://extensions/shortcuts ("" when unbound).
        const commands = await chrome.commands?.getAll?.().catch(() => []) ?? [];
        const shortcut = commands.find((c) => c.name === "open-panel")?.shortcut || "";
        // workerFormats: this worker writes the answer card, so the content script doesn't warm up a model of its own.
        // askRating: after 3 good answers, until the panel says the prompt was seen (setPrefs ratingSeen).
        return { dock: dock === "left" ? "left" : "right", firstUseSeen: firstUseSeen === true, shortcut,
          workerFormats: typeof LanguageModel !== "undefined", askRating: answered >= 3 && ratingSeen !== true,
          guessFirst: guessFirst !== false, glossary: glossary !== false };
      }
      const prefs = {};
      if (["left", "right"].includes(msg.prefs?.dock)) prefs.dock = msg.prefs.dock;
      if (typeof msg.prefs?.firstUseSeen === "boolean") prefs.firstUseSeen = msg.prefs.firstUseSeen;
      if (typeof msg.prefs?.ratingSeen === "boolean") prefs.ratingSeen = msg.prefs.ratingSeen;
      await chrome.storage.local.set(prefs);
      return { ok: true };
    })().then((value) => respond(value), () => respond(null));
    return true;
  });
}

if (typeof chrome !== "undefined" && chrome.runtime) startExtension();
if (typeof module !== "undefined") module.exports = { createSseParser, classify, fallbackError, normalized, proseMove,
  plainAnalysis, scrub, guard, guardFields, retryAfter, validAsk, askError, customOrigin, callSpace, CODES };
