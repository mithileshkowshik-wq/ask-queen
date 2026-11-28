// Plain-words help for Queen's text: chess terms get a one-sentence definition, and moves in standard notation are
// read out ("Nxe5: knight takes on e5"). Nothing here touches the page or the network. split() only cuts a string
// into pieces; content/panel.js turns the pieces into text nodes, so no input can become markup.
(() => {
  // [how the term is written (a regular expression, matched whole-word and in any case), one plain sentence]
  const TERMS = [
    ["forks?|forked|forking", "One piece attacks two or more enemy pieces at once."],
    ["pins?|pinned|pinning", "A piece can't move, or shouldn't, because a more valuable piece stands behind it on the same line."],
    ["skewers?|skewered", "An attack on a valuable piece that has to move away and expose the piece behind it."],
    ["discovered attacks?", "A piece moves out of the way and uncovers an attack from the piece behind it."],
    ["discovered check", "A piece moves out of the way and uncovers a check from the piece behind it."],
    ["outposts?", "A square in the enemy's half where a piece, usually a knight, can't be chased away by pawns."],
    ["(?:half|semi) open files?", "A file with no pawn of your own on it, so your rooks can press along it."],
    ["open files?", "A file with no pawns on it, where rooks and queens move freely."],
    ["fianchetto(?:e[sd])?", "Developing a bishop to the long diagonal, on g2, b2, g7 or b7."],
    ["zwischenzug|in between move|intermezzo", "An in-between move, often a check or a threat, played before the expected one."],
    ["tempo|tempi|tempos", "One move's worth of time, so gaining a tempo means making the opponent spend a move."],
    ["initiative", "The side with the initiative is making the threats, and the other side has to answer them."],
    ["weak squares?", "A square that no pawn can guard any more, so enemy pieces can settle on it."],
    ["passed pawns?|passers?", "A pawn with no enemy pawn in front of it, or on the files beside it, to stop it."],
    ["isolated pawns?|isolani", "A pawn with no friendly pawn on the files beside it, so pieces have to defend it."],
    ["backward pawns?", "A pawn left behind its neighbours that can't safely advance and is hard to defend."],
    ["doubled pawns?", "Two pawns of one colour on the same file, which can't protect each other."],
    ["pawn chains?", "Pawns lined up on a diagonal, each one protecting the next."],
    ["pawn breaks?", "A pawn move that challenges the enemy pawns in order to open lines."],
    ["develop(?:s|ed|ing|ment)?", "Bringing the knights and bishops off their starting squares and into play."],
    ["prophyla(?:xis|ctic)", "A move that stops the opponent's plan before it starts."],
    ["bishop pair", "Having both bishops when the opponent doesn't, which usually helps in open positions."],
    ["batter(?:y|ies)", "Two pieces lined up on the same file or diagonal, such as a queen behind a bishop."],
    ["back rank", "A player's own first row, where a king hemmed in by its pawns can be mated."],
    ["castl(?:e[sd]?|ing)", "The king moves two squares toward a rook and the rook jumps over it, usually to get the king to safety."],
    ["en passant", "A pawn that has just moved two squares can be taken as if it had moved one, on the very next move only."],
    ["exchange sacrifices?", "Giving up a rook for a bishop or a knight to get something else in return."],
    ["gambits?", "An opening that offers a pawn, or more, for faster development or an attack."],
    ["sacrific(?:e[sd]?|ing)", "Giving up material on purpose to get something else, such as an attack."],
    ["compensation", "What a player gets in return for material given up, such as active pieces or an attack."],
    ["cent(?:re|er)", "The four squares in the middle of the board: d4, e4, d5 and e5."],
    ["kingside", "The half of the board where the kings start: files e to h."],
    ["queenside", "The half of the board where the queens start: files a to d."],
    ["long diagonals?", "One of the two diagonals that run from corner to corner."],
    ["space advantage", "More room for your pieces, usually because your pawns are further up the board."],
    ["material", "The pieces and pawns each side has, counted by their usual values."],
    ["blockad(?:e[sd]?|ing)", "Putting a piece right in front of an enemy pawn so that it can't advance."],
    ["zugzwang", "A position where every move the player to move can make harms their own position."],
    ["stalemate", "The side to move has no legal move and isn't in check, so the game is a draw."],
    ["checkmate|mate", "The king is in check and can't get out of it, which ends the game."],
    ["overload(?:ed|ing)?", "A piece with two defensive jobs that can't do both."],
    ["hanging|en prise", "Attacked and not defended, so it can simply be taken."],
    ["endgames?", "The last phase of the game, when few pieces are left and the kings come into play."],
    ["counterplay", "Threats of your own that keep the opponent too busy to carry out their plan."],
  ];
  // A space in a term also matches a hyphen ("back-rank", "half-open file"). One capture group per term says which
  // definition a match belongs to.
  const TERM = new RegExp("(?<![\\w-])(?:" + TERMS.map(([words]) => "(" + words.replace(/ /g, "[ -]") + ")").join("|") + ")(?![\\w-])", "gi");
  // A move in standard notation. A bare square ("d4") is also just a square, so it counts as a move only right after
  // a move number ("4.d4", "4...d5") or with a check or mate mark.
  const SAN = /(?<![\w=])(?:O-O(?:-O)?[+#]?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8][+#]?|[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][18]=[QRBN][+#]?|(?<=\d\.(?:\.\.)?)[a-h][1-8](?![+#])|[a-h][1-8][+#])(?![\w=])/g;
  const PIECE = { K: "king", Q: "queen", R: "rook", B: "bishop", N: "knight" };

  // "Nxe5+" -> "knight takes on e5, with check". Returns "" for anything that isn't a move.
  function san(move) {
    const m = /^(?:(O-O(?:-O)?)|([KQRBN])([a-h]?)([1-8]?)(x?)([a-h][1-8])|(?:([a-h])x)?([a-h][1-8])(?:=([QRBN]))?)([+#]?)$/.exec(typeof move === "string" ? move : "");
    if (!m) return "";
    const [, castle, piece, file, rank, takes, to, pawnFile, pawnTo, promo, mark] = m;
    const end = mark === "#" ? ", checkmate" : mark ? ", with check" : "";
    if (castle) return `castles ${castle === "O-O" ? "kingside" : "queenside"}${end}`;
    if (piece) {
      const from = file && rank ? ` from ${file}${rank}` : file ? ` from the ${file}-file` : rank ? ` from rank ${rank}` : "";
      return `${PIECE[piece]}${from} ${takes ? "takes on" : "to"} ${to}${end}`;
    }
    const made = promo ? `promotes to a ${PIECE[promo]}` : "";
    if (pawnFile) return `${pawnFile}-pawn takes on ${pawnTo}${made ? ` and ${made}` : ""}${end}`;
    return `${made ? `pawn ${made} on` : "pawn to"} ${pawnTo}${end}`;
  }

  // Cuts `text` into strings and { text, tip, san } pieces, in order, so that joining every piece's text gives `text`
  // back. With a `seen` set, each term and each move is marked the first time only.
  function split(text, seen) {
    const s = typeof text === "string" ? text : "", out = [];
    const next = (re, at) => { re.lastIndex = at; return re.exec(s); };
    let at = 0, term = next(TERM, 0), move = next(SAN, 0);
    while (term || move) {
      const m = !move || (term && term.index <= move.index) ? term : move, isTerm = m === term;
      const end = m.index + m[0].length;
      const tip = isTerm ? TERMS[m.findIndex((g, i) => i && g != null) - 1][1] : san(m[0]);
      const key = isTerm ? tip : m[0];
      if (tip && !seen?.has(key)) {
        seen?.add(key);
        if (m.index > at) out.push(s.slice(at, m.index));
        out.push({ text: m[0], tip, san: !isTerm });
        at = end;
      }
      const from = Math.max(end, m.index + 1); // always forward
      if (term && term.index < from) term = next(TERM, from);
      if (move && move.index < from) move = next(SAN, from);
    }
    if (at < s.length) out.push(s.slice(at));
    return out;
  }

  globalThis.AQGlossary = { TERMS, san, split };
})();
