// Shared, DOM-free chess position checks for the content scripts and service worker.
(() => {
  const FILES = "abcdefgh";
  const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const FEN = /^([prnbqkPRNBQK1-8]+(?:\/[prnbqkPRNBQK1-8]+){7}) ([wb]) (-|K?Q?k?q?) (-|[a-h][36]) (\d+) ([1-9]\d*)$/;
  const SAN = /^(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=[QRBN])?)$/;
  const opposite = (side) => side === "w" ? "b" : "w";
  const colorOf = (piece) => piece === piece.toUpperCase() ? "w" : "b";
  const colored = (piece, side) => side === "w" ? piece : piece.toLowerCase();

  function parseFen(fen) {
    const m = typeof fen === "string" && fen.length <= 100 && FEN.exec(fen);
    if (!m || !m[3] || m[0] !== fen || ![+m[5], +m[6]].every(Number.isSafeInteger)) return null;
    const placement = {};
    for (const [rank, row] of m[1].split("/").entries()) {
      let file = 0;
      for (const c of row) {
        if (/\d/.test(c)) file += +c;
        else placement[FILES[file++] + (8 - rank)] = c;
        if (file > 8) return null;
      }
      if (file !== 8 || /\d\d/.test(row)) return null;
    }
    return { placement, side: m[2], castle: m[3], ep: m[4], half: +m[5], full: +m[6] };
  }

  function placementToString(map) {
    const rows = [];
    for (let rank = 8; rank >= 1; rank--) {
      let row = "", empty = 0;
      for (const file of FILES) {
        const piece = map[file + rank];
        if (!piece) empty++;
        else {
          row += (empty || "") + piece;
          empty = 0;
        }
      }
      rows.push(row + (empty || ""));
    }
    return rows.join("/");
  }

  const stripSan = (s) => typeof s === "string" ? s.replace(/(?:[+#?!‼⁇⁈⁉□∞⩲⩱±∓⩵⨀⇆⊕⊙]|\$\d+)+$/u, "") : "";
  const isStrictSan = (s) => typeof s === "string" && !/\s/.test(s) && SAN.test(stripSan(s));
  function normalizeSan(s) {
    return stripSan(s).replace(/^0-0(-0)?$/, (c) => c.replaceAll("0", "O"))
      .replace(/^([a-h](?:x[a-h])?[18])([QRBN])$/, "$1=$2");
  }
  const sameMove = (a, b) => isStrictSan(normalizeSan(a)) && normalizeSan(a) === normalizeSan(b);
  const ok = { ok: true, reason: null };
  const fail = (reason) => ({ ok: false, reason });

  function isPlausibleBoard(map) {
    if (!map || typeof map !== "object") return fail("No pieces");
    const pieces = Object.values(map);
    if (Object.entries(map).some(([sq, p]) => !/^[a-h][1-8]$/.test(sq) || typeof p !== "string" || !/^[KQRBNPkqrbnp]$/.test(p)))
      return fail("Invalid square or piece");
    for (const side of ["w", "b"]) {
      const own = pieces.filter((p) => colorOf(p) === side);
      if (own.filter((p) => p.toUpperCase() === "K").length !== 1) return fail("Expected one king per side");
      if (own.length > 16) return fail("Too many pieces for one side");
    }
    if (Object.entries(map).some(([sq, p]) => /[18]$/.test(sq) && p.toUpperCase() === "P"))
      return fail("Pawn on a back rank");
    return ok;
  }

  function sanParts(san, side) {
    if (!isStrictSan(san)) return null;
    const text = stripSan(san);
    if (text.startsWith("O-O")) {
      const rank = side === "w" ? "1" : "8";
      const short = text === "O-O";
      return { piece: "K", from: "e" + rank, to: (short ? "g" : "c") + rank,
        rookFrom: (short ? "h" : "a") + rank, rookTo: (short ? "f" : "d") + rank };
    }
    const [, prefix, to, promotion] = /^(.*)([a-h][1-8])(?:=([QRBN]))?$/.exec(text);
    return { piece: /^[KQRBN]/.test(prefix) ? prefix[0] : "P", to, promotion,
      file: /[a-h]/.exec(prefix)?.[0], rank: /[1-8]/.exec(prefix)?.[0], capture: prefix.includes("x") };
  }

  function preSendCheck({ rootFen, moves, board, highlightSide }) {
    const root = parseFen(rootFen);
    if (!root || !Array.isArray(moves) || !moves.every(isStrictSan) || board?.valid === false)
      return fail("Position or move list is unreadable");
    const placement = board?.placement ?? board;
    const map = typeof placement === "string" ? parseFen(placement + " w - - 0 1")?.placement : placement;
    if (!isPlausibleBoard(map).ok) return fail("Invalid board");
    const side = moves.length % 2 ? opposite(root.side) : root.side;
    if (highlightSide && highlightSide !== side) return fail("Side to move disagrees");
    if (Object.keys(map).length !== Object.keys(root.placement).length - moves.filter((m) => m.includes("x")).length)
      return fail("Piece count disagrees");
    if (!moves.length) {
      return placementToString(map) === placementToString(root.placement) && (!board?.side || board.side === side)
        ? ok : fail("Starting position disagrees");
    }
    const mover = opposite(side);
    const last = sanParts(moves.at(-1), mover);
    if (map[last.to] !== colored(last.promotion || last.piece, mover) ||
        (last.rookTo && map[last.rookTo] !== colored("R", mover))) return fail("Last move disagrees");
    return ok;
  }

  function sanMatchesUci(san, uci, fen) {
    const root = parseFen(fen);
    if (!root || typeof uci !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci) || /\s/.test(uci)) return false;
    const move = sanParts(san, root.side);
    const from = uci.slice(0, 2);
    return !!move && uci.slice(2, 4) === move.to && (uci[4] || "") === (move.promotion || "").toLowerCase() &&
      (!move.from || move.from === from) && (!move.file || move.file === from[0]) &&
      (!move.rank || move.rank === from[1]) && root.placement[from] === colored(move.piece, root.side);
  }

  // snapshot.castle/ep are present only when the page exposed an exact FEN; then they must match too.
  function verifyBest(fen, snapshot) {
    const root = parseFen(fen);
    return !!root && root.side === snapshot?.side && placementToString(root.placement) === snapshot.placement &&
      (snapshot.castle === undefined || (root.castle === snapshot.castle && root.ep === snapshot.ep));
  }

  // Check one move's geometry and footprint. The server is responsible for check and mate legality.
  function reachable(piece, from, to, map, side, capture) {
    const x = FILES.indexOf(from[0]), y = +from[1];
    const dx = FILES.indexOf(to[0]) - x, dy = +to[1] - y;
    const a = Math.abs(dx), b = Math.abs(dy);
    if (!a && !b) return false;
    if (piece === "N") return a * b === 2;
    if (piece === "K") return Math.max(a, b) === 1;
    const dir = side === "w" ? 1 : -1;
    if (piece === "P") {
      if (capture) return a === 1 && dy === dir;
      return !a && (dy === dir || (dy === 2 * dir && y === (dir === 1 ? 2 : 7) && !map[from[0] + (y + dir)]));
    }
    const diagonal = a === b;
    if (!(diagonal ? piece !== "R" : piece !== "B" && (!a || !b))) return false;
    for (let i = 1; i < Math.max(a, b); i++) {
      if (map[FILES[x + Math.sign(dx) * i] + (y + Math.sign(dy) * i)]) return false;
    }
    return true;
  }

  function verifyExplain(fen, snapshotPlacement, san) {
    const root = parseFen(fen);
    if (!root) return false;
    const { placement, side, ep } = root;
    const move = sanParts(san, side);
    const after = typeof snapshotPlacement === "string"
      ? parseFen(snapshotPlacement + " w - - 0 1")?.placement : snapshotPlacement;
    if (!move || !isPlausibleBoard(after).ok || !isPlausibleBoard(placement).ok) return false;
    const { to, piece, promotion, rookFrom, rookTo, capture } = move;
    const beforeTarget = placement[to];
    if (piece === "P" && !!promotion !== (to[1] === (side === "w" ? "8" : "1"))) return false;
    const epCapture = capture && !beforeTarget && piece === "P" && to === ep;
    if (capture && !epCapture && (!beforeTarget || colorOf(beforeTarget) === side || beforeTarget.toUpperCase() === "K")) return false;
    if (!capture && beforeTarget) return false;
    if (rookFrom) {
      const right = colored(rookFrom[0] === "h" ? "K" : "Q", side);
      if (!root.castle.includes(right) || placement[rookFrom] !== colored("R", side) || placement[rookTo] ||
          (rookFrom[0] === "a" && placement["b" + to[1]])) return false;
    }
    return Object.keys(placement).some((from) => {
      if (placement[from] !== colored(piece, side) || after[from] ||
          (move.file && move.file !== from[0]) || (move.rank && move.rank !== from[1]) ||
          (rookFrom ? from !== move.from : !reachable(piece, from, to, placement, side, capture))) return false;
      const next = { ...placement, [to]: colored(promotion || piece, side) };
      delete next[from];
      if (epCapture) {
        const captured = to[0] + from[1];
        if (next[captured] !== colored("P", opposite(side))) return false;
        delete next[captured];
      }
      if (rookFrom) {
        next[rookTo] = next[rookFrom];
        delete next[rookFrom];
      }
      return placementToString(next) === placementToString(after);
    });
  }

  // Is `sq` attacked by side `by`? Knights, kings, pawns, then sliding pieces stopped by the first blocker.
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  function attacked(map, sq, by) {
    const x = FILES.indexOf(sq[0]), y = +sq[1];
    const at = (dx, dy) => FILES[x + dx] && y + dy >= 1 && y + dy <= 8 ? map[FILES[x + dx] + (y + dy)] : undefined;
    const is = (p, types) => !!p && colorOf(p) === by && types.includes(p.toUpperCase());
    if ([[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]].some(([dx, dy]) => is(at(dx, dy), "N")) ||
        DIRS.some(([dx, dy]) => is(at(dx, dy), "K")) || [-1, 1].some((dx) => is(at(dx, by === "w" ? -1 : 1), "P"))) return true;
    return DIRS.some(([dx, dy]) => {
      for (let i = 1; i < 8; i++) {
        const p = at(dx * i, dy * i);
        if (p) return is(p, dx && dy ? "QB" : "QR");
        if (!FILES[x + dx * i] || y + dy * i < 1 || y + dy * i > 8) return false;
      }
      return false;
    });
  }
  const kingOf = (map, side) => Object.keys(map).find((sq) => map[sq] === colored("K", side));
  const safe = (map, side) => !attacked(map, kingOf(map, side), opposite(side));

  // Can `side` (to move) legally take en passant on `square` (rank 3 or 6) in `map`? The pushed pawn sits just past
  // the square; an own pawn beside it may take only if its king is not left in check.
  function enPassant(map, side, square) {
    if (!/^[a-h][36]$/.test(square || "") || !map) return false;
    const pushed = square[0] + (square[1] === "3" ? "4" : "5"), x = FILES.indexOf(square[0]);
    if (map[pushed] !== colored("P", opposite(side)) || map[square] || !kingOf(map, side)) return false;
    return [-1, 1].some((dx) => {
      const sq = FILES[x + dx] && FILES[x + dx] + pushed[1];
      if (!sq || map[sq] !== colored("P", side)) return false;
      const after = { ...map, [square]: map[sq] };
      delete after[sq];
      delete after[pushed];
      return safe(after, side);
    });
  }

  // Full SAN replay from a root FEN to a six-field FEN, or null if any move is not legal there. SAN disambiguation
  // is resolved by legality (the mover's king may not be left in check); castling needs the right, empty squares and
  // no attacked king squares. Rights drop on king and rook moves and on rook captures; en passant is written only
  // when a legal capture exists (as python-chess and lichess do). Check and mate marks are not verified.
  function replay(rootFen, sans) {
    const root = parseFen(rootFen);
    if (!root || !Array.isArray(sans) || !isPlausibleBoard(root.placement).ok) return null;
    let { placement: map, side, castle, ep, half, full } = root;
    castle = castle.replace("-", "");
    for (const san of sans) {
      const m = sanParts(san, side), them = opposite(side);
      if (!m) return null;
      let next, from;
      if (m.rookFrom) {
        const between = m.rookFrom[0] === "h" ? "fg" : "bcd";
        if (!castle.includes(colored(m.rookFrom[0] === "h" ? "K" : "Q", side)) || map[m.from] !== colored("K", side) ||
            map[m.rookFrom] !== colored("R", side) || [...between].some((f) => map[f + m.to[1]]) ||
            [m.from, m.rookTo, m.to].some((sq) => attacked(map, sq, them))) return null;
        next = { ...map, [m.to]: map[m.from], [m.rookTo]: map[m.rookFrom] };
        delete next[m.from];
        delete next[m.rookFrom];
        from = m.from;
      } else {
        const target = map[m.to];
        const enPassant = m.piece === "P" && m.capture && !target && m.to === ep;
        if (m.capture !== !!(target || enPassant) || (target && (colorOf(target) === side || target.toUpperCase() === "K")) ||
            (m.piece === "P" && !!m.promotion !== (m.to[1] === (side === "w" ? "8" : "1")))) return null;
        const options = Object.keys(map).filter((sq) => map[sq] === colored(m.piece, side) && (!m.file || sq[0] === m.file) &&
          (!m.rank || sq[1] === m.rank) && reachable(m.piece, sq, m.to, map, side, m.capture)).map((sq) => {
          const after = { ...map, [m.to]: colored(m.promotion || m.piece, side) };
          delete after[sq];
          if (enPassant) delete after[m.to[0] + sq[1]];
          return [sq, after];
        }).filter(([, after]) => safe(after, side));
        if (options.length !== 1) return null;
        [from, next] = options[0];
      }
      for (const [sq, rights] of [["e1", "KQ"], ["e8", "kq"], ["a1", "Q"], ["h1", "K"], ["a8", "q"], ["h8", "k"]])
        if (from === sq || m.to === sq) castle = castle.replace(new RegExp(`[${rights}]`, "g"), "");
      ep = m.piece === "P" && Math.abs(m.to[1] - from[1]) === 2 && enPassant(next, them, m.to[0] + (side === "w" ? "3" : "6"))
        ? m.to[0] + (side === "w" ? "3" : "6") : "-";
      half = m.piece === "P" || m.capture ? 0 : half + 1;
      if (side === "b") full++;
      map = next;
      side = them;
    }
    return [placementToString(map), side, castle || "-", ep, half, full].join(" ");
  }

  // Every legal move of the side to move as { piece, from, to, promo, capture, castle, next }: a geometric candidate
  // (reachable) is kept only if the mover's king is safe after it; castling uses replay's rules. `next` is the placement
  // after the move.
  const SQUARES = [...FILES].flatMap((f) => [1, 2, 3, 4, 5, 6, 7, 8].map((r) => f + r));
  function generate({ placement: map, side, castle, ep }) {
    const out = [], them = opposite(side), last = side === "w" ? "8" : "1";
    for (const [from, p] of Object.entries(map)) {
      if (colorOf(p) !== side) continue;
      const piece = p.toUpperCase();
      for (const to of SQUARES) {
        const target = map[to];
        if (target && (colorOf(target) === side || target.toUpperCase() === "K")) continue;
        const epCapture = piece === "P" && !target && to === ep && to[1] === (side === "w" ? "6" : "3") &&
          map[to[0] + from[1]] === colored("P", them);
        const capture = !!target || epCapture;
        if ((piece === "P" && (from[0] !== to[0]) !== capture) || !reachable(piece, from, to, map, side, capture)) continue;
        const next = { ...map, [to]: p };
        delete next[from];
        if (epCapture) delete next[to[0] + from[1]];
        if (!safe(next, side)) continue;
        for (const promo of piece === "P" && to[1] === last ? "QRBN" : [""])
          out.push({ piece, from, to, promo, capture, next: promo ? { ...next, [to]: colored(promo, side) } : next });
      }
    }
    const rank = side === "w" ? "1" : "8";
    for (const [right, rook, between, kingTo, rookTo] of [["K", "h", "fg", "g", "f"], ["Q", "a", "bcd", "c", "d"]]) {
      if (!castle.includes(colored(right, side)) || map["e" + rank] !== colored("K", side) || map[rook + rank] !== colored("R", side) ||
          [...between].some((f) => map[f + rank]) || ["e", rookTo, kingTo].some((f) => attacked(map, f + rank, them))) continue;
      const next = { ...map, [kingTo + rank]: map["e" + rank], [rookTo + rank]: map[rook + rank] };
      delete next["e" + rank];
      delete next[rook + rank];
      out.push({ piece: "K", from: "e" + rank, to: kingTo + rank, promo: "", capture: false, castle: right === "K" ? "O-O" : "O-O-O", next });
    }
    return out;
  }

  // SAN as python-chess writes it: rivals are other legal moves of the same piece type to the same square; the file
  // disambiguates if it is unique among them, else the rank, else both. "+" for check, "#" when the reply has no move
  // (castling rights don't matter there: a side in check can't castle).
  function legal(fen) {
    const root = parseFen(fen);
    if (!root || !isPlausibleBoard(root.placement).ok) return [];
    const all = generate(root), them = opposite(root.side);
    return all.map((m) => {
      let san = m.castle;
      if (!san) {
        const dest = (m.capture ? "x" : "") + m.to + (m.promo ? "=" + m.promo : "");
        const rivals = all.filter((o) => !o.castle && o.piece === m.piece && o.to === m.to && o.from !== m.from);
        const hint = m.piece === "P" ? (m.capture ? m.from[0] : "") : !rivals.length ? ""
          : rivals.every((o) => o.from[0] !== m.from[0]) ? m.from[0] : rivals.every((o) => o.from[1] !== m.from[1]) ? m.from[1] : m.from;
        san = (m.piece === "P" ? "" : m.piece) + hint + dest;
      }
      if (attacked(m.next, kingOf(m.next, them), root.side)) {
        const ep = m.piece === "P" && Math.abs(m.to[1] - m.from[1]) === 2 ? m.to[0] + (root.side === "w" ? "3" : "6") : "-";
        san += generate({ placement: m.next, side: them, castle: "", ep }).length ? "+" : "#";
      }
      return { ...m, san };
    });
  }
  const legalMoves = (fen) => legal(fen).map((m) => m.san);

  // Lenient user input to one legal SAN, or null. Marks, "x", "=", "-" and spaces are ignored. A UCI-shaped text is
  // read as UCI only. A leading "b" may be the bishop or the b-pawn: both readings are tried, and two legal matches
  // are ambiguous. Any other letter has one reading in any case, so "nf3" is Nf3 and "b4" stays a pawn move.
  function matchGuess(fen, text) {
    if (typeof text !== "string" || text.length > 24) return null;
    const moves = legal(fen), t = text.replace(/[\s+#!?]/g, "");
    const castle = /^[0o]-?[0o](-?[0o])?$/i.exec(t);
    const s = t.replace(/[x×:=-]/gi, "");
    let found;
    if (castle) found = moves.filter((m) => m.castle === (castle[1] ? "O-O-O" : "O-O"));
    else if (/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(s)) {
      const [from, to, promo = ""] = [s.slice(0, 2), s.slice(2, 4), s.slice(4)].map((x) => x.toLowerCase());
      found = moves.filter((m) => m.from === from && m.to === to && m.promo.toLowerCase() === promo);
    } else {
      const c = s[0] || "";
      const readings = /[KQRN]/i.test(c) || c === "B" ? [[c.toUpperCase(), s.slice(1)]] : c === "b" ? [["B", s.slice(1)], ["P", s]] : [["P", s]];
      found = readings.flatMap(([piece, rest]) => {
        const m = /^([a-h])?([1-8])?([a-h][1-8])([qrbn])?$/i.exec(rest);
        if (!m) return [];
        const [, file, rank, to, promo = ""] = m.map((x) => x?.toLowerCase());
        return moves.filter((o) => !o.castle && o.piece === piece && o.to === to && o.promo.toLowerCase() === promo &&
          (piece === "P" ? !rank && (file ? o.capture && o.from[0] === file : !o.capture)
            : !promo && (!file || o.from[0] === file) && (!rank || o.from[1] === rank)));
      });
    }
    return found.length === 1 ? found[0].san : null;
  }

  // The longest legal prefix of `sans` from `rootFen`, each step with the position after it and its from and to
  // squares (the king's, for castling).
  function line(rootFen, sans) {
    const out = [];
    let fen = rootFen;
    for (const san of Array.isArray(sans) ? sans : []) {
      const next = replay(fen, [san]);
      if (!next) break;
      const { placement, side } = parseFen(fen), after = parseFen(next).placement, m = sanParts(san, side);
      out.push({ san, fen: next, to: m.to,
        from: m.from || Object.keys(placement).find((sq) => colorOf(placement[sq]) === side && !after[sq]) });
      fen = next;
    }
    return out;
  }

  function moveLabel(san, rootFen, plyIndex) {
    const root = parseFen(rootFen);
    if (!root || !Number.isSafeInteger(plyIndex) || plyIndex < 0) return san;
    const ply = plyIndex + (root.side === "b" ? 1 : 0);
    return (root.full + Math.floor(ply / 2)) + (ply % 2 ? "..." : ".") + san;
  }

  globalThis.AQChess = { START_FEN, parseFen, placementToString, isStrictSan, stripSan, sameMove,
    isPlausibleBoard, preSendCheck, verifyBest, verifyExplain, sanMatchesUci, moveLabel, replay, enPassant, legalMoves, matchGuess, line };
})();
