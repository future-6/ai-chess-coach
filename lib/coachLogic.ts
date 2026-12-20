import { Chess } from "chess.js";
import {
  isPositionCompatibleWithTarget,
  pickTargetOpeningReply,
} from "./openingLookup";
import type {
  CoachRequest,
  CoachResponse,
  EngineScore,
  HintLevel,
  MoveClassification,
  PrincipleFinding,
  Side,
} from "./types";

const MATE_CP_BASE = 10000;

/**
 * Convert an EngineScore (White's perspective) into a comparable numeric centipawn value.
 */
export function scoreToComparableCp(score: EngineScore | null): number | null {
  if (!score) return null;
  if (score.mate !== null) {
    if (score.mate === 0) return 0;
    const sign = score.mate > 0 ? 1 : -1;
    // Closer mates are strictly better
    return sign * (MATE_CP_BASE - Math.min(Math.abs(score.mate), 50) * 100);
  }
  if (score.cp !== null && Number.isFinite(score.cp)) {
    return score.cp;
  }
  return null;
}

/**
 * Compute centipawn loss for a move made by `moverSide`.
 * Both `evalBefore` and `evalAfter` are expressed from White's perspective.
 * Returns a non-negative integer (clamped at 0 when depth shifts improve the eval).
 */
export function computeCentipawnLoss(
  evalBefore: EngineScore | null,
  evalAfter: EngineScore | null,
  moverSide: Side
): number | null {
  const before = scoreToComparableCp(evalBefore);
  const after = scoreToComparableCp(evalAfter);
  if (before === null || after === null) return null;

  const moverBefore = moverSide === "w" ? before : -before;
  const moverAfter = moverSide === "w" ? after : -after;
  const loss = moverBefore - moverAfter;
  return Math.max(0, Math.round(loss));
}

/**
 * Classify a move based on centipawn loss.
 */
export function classifyMove(centipawnLoss: number | null): MoveClassification | null {
  if (centipawnLoss === null || !Number.isFinite(centipawnLoss)) return null;
  const loss = Math.max(0, centipawnLoss);
  if (loss <= 20) return "Best";
  if (loss <= 50) return "Good";
  if (loss <= 100) return "Inaccuracy";
  if (loss <= 250) return "Mistake";
  return "Blunder";
}

/**
 * Format an EngineScore for UI display (White's perspective).
 */
export function formatEvalScore(score: EngineScore | null): string {
  if (!score) return "0.0";
  if (score.mate !== null) {
    if (score.mate === 0) return "0.0";
    return score.mate > 0 ? `M${score.mate}` : `-M${Math.abs(score.mate)}`;
  }
  const cp = score.cp ?? 0;
  const pawns = cp / 100;
  if (Math.abs(pawns) < 0.05) return "0.0";
  const sign = pawns > 0 ? "+" : "";
  return `${sign}${pawns.toFixed(1)}`;
}

/**
 * Convert an EngineScore to a White-advantage percentage (2–98%) for the eval bar.
 */
export function evalToWhitePercentage(score: EngineScore | null): number {
  if (!score) return 50;
  if (score.mate !== null) {
    if (score.mate === 0) return 50;
    return score.mate > 0 ? 98 : 2;
  }
  const cp = score.cp ?? 0;
  const pct = 50 + 50 * (2 / (1 + Math.exp(-0.0038 * cp)) - 1);
  return Math.max(2, Math.min(98, Math.round(pct * 10) / 10));
}

/**
 * Determine whether concrete Stockfish candidate moves should be exposed to the
 * LLM / coach prompt. For Levels 1 & 2, engine moves are ONLY included during
 * severe blunder recovery; otherwise coaching stays opening-first & principle-driven.
 */
export function shouldIncludeEngineCandidates(req: Pick<
  CoachRequest,
  "hintLevel" | "classification" | "centipawnLoss"
>): boolean {
  if (req.hintLevel === 3) return true;
  if (req.classification === "Blunder") return true;
  if (req.centipawnLoss !== null && req.centipawnLoss > 250) return true;
  return false;
}

// --- Anti-Spoiler Detection & Sanitization ---

const CASTLING_REGEX = /\b(?:O-O-O|O-O|0-0-0|0-0)\b/g;
const PIECE_SAN_REGEX =
  /\b(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?)\b/g;
const PAWN_SAN_SPECIAL_REGEX =
  /\b(?:[a-h]x[a-h][1-8](?:=[QRBN])?[+#]?|[a-h][18]=[QRBN][+#]?)\b/g;
const UCI_MOVE_REGEX = /\b[a-h][1-8][a-h][1-8][qrbn]?\b/gi;
const BARE_SQUARE_REGEX = /\b[a-h][1-8]\b/g;

export function containsSpoiler(
  text: string,
  hintLevel: HintLevel,
  hiddenCandidates: Array<{ san?: string; uci?: string }> = []
): boolean {
  if (hintLevel === 3) return false;

  for (const cand of hiddenCandidates) {
    if (cand.san) {
      const escapedSan = cand.san.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const stripped = cand.san.replace(/[+#!?]+$/g, "");
      const escapedStripped = stripped.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const sanRe = new RegExp(`\\b(?:${escapedSan}|${escapedStripped})(?![a-zA-Z0-9])`);
      if (sanRe.test(text)) return true;
    }
    if (cand.uci) {
      const uciRe = new RegExp(`\\b${cand.uci}\\b`, "i");
      if (uciRe.test(text)) return true;
    }
  }

  CASTLING_REGEX.lastIndex = 0;
  PIECE_SAN_REGEX.lastIndex = 0;
  PAWN_SAN_SPECIAL_REGEX.lastIndex = 0;
  UCI_MOVE_REGEX.lastIndex = 0;
  BARE_SQUARE_REGEX.lastIndex = 0;

  return (
    CASTLING_REGEX.test(text) ||
    PIECE_SAN_REGEX.test(text) ||
    PAWN_SAN_SPECIAL_REGEX.test(text) ||
    UCI_MOVE_REGEX.test(text) ||
    BARE_SQUARE_REGEX.test(text)
  );
}

/**
 * Scrub accidental spoilers from Level 1 or Level 2 coach text.
 */
export function enforceAntiSpoiler(
  text: string,
  hintLevel: HintLevel,
  hiddenCandidates: Array<{ san?: string; uci?: string }> = [],
  safeFallbackText?: string
): { message: string; spoilerFiltered: boolean } {
  if (hintLevel === 3) {
    return { message: text.trim(), spoilerFiltered: false };
  }

  const leaked = containsSpoiler(text, hintLevel, hiddenCandidates);
  if (!leaked) {
    return { message: text.trim(), spoilerFiltered: false };
  }

  if (safeFallbackText) {
    return { message: safeFallbackText, spoilerFiltered: true };
  }

  const scrubbed = text
    .replace(CASTLING_REGEX, "castling")
    .replace(UCI_MOVE_REGEX, "that move")
    .replace(PIECE_SAN_REGEX, "that piece move")
    .replace(PAWN_SAN_SPECIAL_REGEX, "that pawn break")
    .replace(BARE_SQUARE_REGEX, "that square")
    .replace(/\s{2,}/g, " ")
    .trim();

  return { message: scrubbed, spoilerFiltered: true };
}

// --- Deterministic Opening-Principle Analyzer ---

const CENTRAL_SQUARES = new Set(["d4", "e4", "d5", "e5"]);
const FLANK_FILES = new Set(["a", "b", "g", "h"]);

/**
 * Analyze the player's opening habits purely from move history and board state
 * (zero Stockfish involvement). All prose returned here is strictly anti-spoiler
 * safe for both Level 1 and Level 2 coaching.
 */
export function analyzeOpeningPrinciples(
  moves: string[],
  playerColor: Side,
  currentFen?: string
): PrincipleFinding[] {
  const findings: PrincipleFinding[] = [];
  if (moves.length === 0) return findings;

  const chess = new Chess();
  interface TracedMove {
    ply: number;
    side: Side;
    piece: string;
    from: string;
    to: string;
    san: string;
    captured: boolean;
    flags: string;
  }
  const trace: TracedMove[] = [];

  for (let i = 0; i < moves.length; i++) {
    try {
      const mv = chess.move(moves[i]);
      if (!mv) break;
      trace.push({
        ply: i + 1,
        side: mv.color,
        piece: mv.piece,
        from: mv.from,
        to: mv.to,
        san: mv.san,
        captured: Boolean(mv.captured),
        flags: mv.flags,
      });
    } catch {
      break;
    }
  }

  if (trace.length > 24) return findings;

  const boardChess = currentFen
    ? (() => {
        try {
          return new Chess(currentFen);
        } catch {
          return chess;
        }
      })()
    : chess;

  const playerMoves = trace.filter((m) => m.side === playerColor);
  const openingWindow = playerMoves.filter((m) => m.ply <= 14);
  const playerMoveCount = playerMoves.length;

  // 1. Moved the same piece twice early (without capturing)
  const pieceLocations = new Map<
    string,
    { moves: number; captures: number; piece: string }
  >();
  for (const mv of openingWindow.filter(
    (m) => m.ply <= 12 && m.piece !== "p" && m.piece !== "k"
  )) {
    const existing = pieceLocations.get(mv.from);
    if (existing) {
      pieceLocations.delete(mv.from);
      pieceLocations.set(mv.to, {
        moves: existing.moves + 1,
        captures: existing.captures + (mv.captured ? 1 : 0),
        piece: mv.piece,
      });
    } else {
      pieceLocations.set(mv.to, {
        moves: 1,
        captures: mv.captured ? 1 : 0,
        piece: mv.piece,
      });
    }
  }

  const repeatedEntry = Array.from(pieceLocations.values()).find(
    (entry) => entry.moves >= 2 && entry.captures < entry.moves
  );
  if (repeatedEntry) {
    const pieceLabel =
      repeatedEntry.piece === "n"
        ? "knight"
        : repeatedEntry.piece === "b"
          ? "bishop"
          : repeatedEntry.piece === "q"
            ? "queen"
            : "rook";
    findings.push({
      id: "moved-piece-twice",
      severity: "warning",
      zone: "the center",
      label: "Moving the same piece twice",
      nudge:
        "Check whether you are spending extra turns repositioning an already active piece while other pieces wait on the back rank.",
      spotlight: `You moved your ${pieceLabel} more than once early in the opening. Look at your undeveloped minor pieces and ask which one can join the fight next.`,
    });
  }

  // 2. Early queen sortie (queen moved within first 4 player moves while minors still sleep)
  const earlyQueenMove = openingWindow.find((m) => m.piece === "q" && m.ply <= 8);
  const homeRank = playerColor === "w" ? "1" : "8";
  const homeMinors =
    playerColor === "w"
      ? (["b1", "c1", "f1", "g1"] as const)
      : (["b8", "c8", "f8", "g8"] as const);
  const undevelopedCount = homeMinors.filter((sq) => {
    const p = boardChess.get(sq);
    return p && p.color === playerColor && (p.type === "n" || p.type === "b");
  }).length;

  if (earlyQueenMove && undevelopedCount >= 2) {
    findings.push({
      id: "early-queen",
      severity: "warning",
      zone: "the center",
      label: "Early queen development",
      nudge:
        "Bringing out your strongest piece too soon can hand your opponent free attacking tempos as they develop naturally.",
      spotlight:
        "Your queen entered the game while minor pieces are still undeveloped. Focus on completing development and sheltering your king so your queen isn't chased around.",
    });
  }

  // 3. Delayed castling (move 5+ with king still uncastled and castling rights intact)
  const hasCastled = playerMoves.some(
    (m) => m.flags.includes("k") || m.flags.includes("q") || m.san.startsWith("O-O")
  );
  const rights = boardChess.getCastlingRights(playerColor);
  const canStillCastle = rights.k || rights.q;
  if (!hasCastled && playerMoveCount >= 5 && canStillCastle) {
    findings.push({
      id: "delayed-castling",
      severity: "warning",
      zone: "the kingside",
      label: "Delayed castling",
      nudge:
        "Before launching any new plan, check how exposed your king still is near the middle of the board.",
      spotlight:
        "Your king is still uncastled well into the opening. Look toward the kingside or queenside flank to clear space between your king and rook and tuck your king to safety.",
    });
  }

  // 4. Blocked bishop (central pawn placed in front of an undeveloped bishop on its home square)
  const blockedSide: string[] = [];
  if (playerColor === "w") {
    const c1 = boardChess.get("c1");
    const d2 = boardChess.get("d2");
    const d3 = boardChess.get("d3");
    const e2 = boardChess.get("e2");
    const e3 = boardChess.get("e3");
    const f1 = boardChess.get("f1");
    if (
      c1?.type === "b" &&
      c1.color === "w" &&
      (d3?.type === "p" || (d2?.type === "p" && e3?.type === "p"))
    ) {
      blockedSide.push("dark-squared bishop");
    }
    if (f1?.type === "b" && f1.color === "w" && e3?.type === "p" && d2?.type === "p") {
      blockedSide.push("light-squared bishop");
    }
    if (
      blockedSide.length === 0 &&
      c1?.type === "b" &&
      c1.color === "w" &&
      e2?.type !== "p" &&
      d3?.type === "p"
    ) {
      blockedSide.push("queenside bishop");
    }
  } else {
    const c8 = boardChess.get("c8");
    const d7 = boardChess.get("d7");
    const d6 = boardChess.get("d6");
    const e7 = boardChess.get("e7");
    const e6 = boardChess.get("e6");
    const f8 = boardChess.get("f8");
    if (
      c8?.type === "b" &&
      c8.color === "b" &&
      (d6?.type === "p" || (d7?.type === "p" && e6?.type === "p"))
    ) {
      blockedSide.push("light-squared bishop");
    }
    if (f8?.type === "b" && f8.color === "b" && e6?.type === "p" && d7?.type === "p") {
      blockedSide.push("dark-squared bishop");
    }
    if (
      blockedSide.length === 0 &&
      c8?.type === "b" &&
      c8.color === "b" &&
      e7?.type !== "p" &&
      d6?.type === "p"
    ) {
      blockedSide.push("queenside bishop");
    }
  }

  if (blockedSide.length > 0 && playerMoveCount >= 3 && undevelopedCount >= 2) {
    const labelBishop = blockedSide[0];
    findings.push({
      id: "blocked-bishop",
      severity: "info",
      zone: "the center",
      label: "Cramped / blocked bishop",
      nudge:
        "Notice whether one of your own pawns is keeping a long-range minor piece trapped behind the pawn chain.",
      spotlight: `Your ${labelBishop} is still stuck behind your central pawns. Think about how to open a diagonal or trade off passive pieces before the position locks.`,
    });
  }

  // 5. Neglected center (2+ flank pawn moves in first 4 moves with zero central pawn presence)
  const earlyMoves = playerMoves.slice(0, 4);
  const flankPawnMoves = earlyMoves.filter(
    (m) => m.piece === "p" && FLANK_FILES.has(m.from[0])
  ).length;
  const claimedCenter = earlyMoves.some(
    (m) => m.piece === "p" && CENTRAL_SQUARES.has(m.to)
  );
  if (earlyMoves.length >= 2 && flankPawnMoves >= 2 && !claimedCenter) {
    findings.push({
      id: "neglected-center",
      severity: "warning",
      zone: "the center",
      label: "Neglecting the center",
      nudge:
        "Too many wing pawn moves early on leave the middle wide open for your opponent to dominate.",
      spotlight:
        "Your pawns have mostly pushed on the flanks while the center stays uncontested. Shift attention toward the central files to fight for space and open diagonals for your minor pieces.",
    });
  }

  // 6. Undeveloped minor pieces after move 4
  if (playerMoveCount >= 4 && undevelopedCount >= 3) {
    findings.push({
      id: "undeveloped-minors",
      severity: "info",
      zone: playerColor === "w" ? "the kingside" : "the queenside",
      label: "Behind in development",
      nudge:
        "Most of your army is still waiting on the starting rank—ask which resting piece needs a job right now.",
      spotlight: `You still have ${undevelopedCount} minor pieces on the back rank (rank ${homeRank}). Focus on coordinating knights and bishops toward the center before starting flank adventures.`,
    });
  }

  return findings.sort((a, b) => {
    if (a.severity === b.severity) return 0;
    return a.severity === "warning" ? -1 : 1;
  });
}

// --- Helpers to describe a candidate move WITHOUT revealing squares/SAN ---

const PIECE_NAME_FROM_SAN: Record<string, string> = {
  K: "king",
  Q: "queen",
  R: "rook",
  B: "bishop",
  N: "knight",
};

function getPieceRoleFromSan(san: string): string {
  const clean = san.replace(/[+#!?]+$/g, "");
  if (clean.startsWith("O-O")) return "king safety (castling structure)";
  const first = clean[0];
  if (first && PIECE_NAME_FROM_SAN[first]) {
    return PIECE_NAME_FROM_SAN[first];
  }
  return "pawn structure";
}

function getBoardZoneFromUci(uci: string): string {
  if (uci.length < 4) return "the center";
  const destFile = uci[2];
  if (destFile === "d" || destFile === "e") return "the center";
  if (destFile === "f" || destFile === "g" || destFile === "h") return "the kingside";
  if (destFile === "a" || destFile === "b" || destFile === "c") return "the queenside";
  return "the center";
}

export interface TargetOpeningGuidance {
  san: string;
  uci: string;
  stage: "entering-line" | "common-reply";
  replyName: string;
  plan: string;
  isTargetMoveBlunder: boolean;
}

/**
 * When a Target Opening is active and the current board position is still compatible
 * with it, resolve the next move from that target opening and check whether it would
 * hang a severe tactical blunder relative to Stockfish's #1 candidate.
 */
export function getTargetOpeningGuidance(
  req: Pick<
    CoachRequest,
    "targetOpening" | "moves" | "fen" | "topCandidates" | "playerColor"
  >
): TargetOpeningGuidance | null {
  const { targetOpening, moves, fen, topCandidates, playerColor } = req;
  if (!targetOpening) return null;
  if (!isPositionCompatibleWithTarget(moves, fen, targetOpening)) return null;

  // Deterministic pick (rng = () => 0) so Level 3 & LLM prompts stay stable across renders
  const picked = pickTargetOpeningReply(targetOpening, moves, fen, () => 0);
  if (!picked) return null;

  const isEnteringLine = moves.length < targetOpening.moves.length;
  const matchedReply = targetOpening.replies.find(
    (r) => r.move.replace(/[!?]+$/g, "") === picked.san.replace(/[!?]+$/g, "")
  );

  // Check if the target move would actually be a blunder compared to Stockfish's top choice
  let isTargetMoveBlunder = false;
  const top = topCandidates[0];
  const targetCand = topCandidates.find(
    (c) =>
      c.uci === picked.uci ||
      c.san.replace(/[+#!?]+$/g, "") === picked.san.replace(/[+#!?]+$/g, "")
  );
  if (top && targetCand && top.uci !== targetCand.uci) {
    const topCp = scoreToComparableCp(top.score);
    const targetCp = scoreToComparableCp(targetCand.score);
    if (topCp !== null && targetCp !== null) {
      const sideFactor = playerColor === "w" ? 1 : -1;
      const loss = sideFactor * (topCp - targetCp);
      if (loss > 250) {
        isTargetMoveBlunder = true;
      }
    }
  }

  return {
    san: picked.san,
    uci: picked.uci,
    stage: isEnteringLine ? "entering-line" : "common-reply",
    replyName: matchedReply?.name ?? targetOpening.name,
    plan: matchedReply?.plan ?? targetOpening.idea,
    isTargetMoveBlunder,
  };
}

function getHintTitle(hintLevel: HintLevel): string {
  switch (hintLevel) {
    case 1:
      return "Subtle Nudge";
    case 2:
      return "Spotlight";
    case 3:
      return "Reveal Idea";
  }
}

/**
 * Produce a concise post-move explanation comparing the player's actual move
 * against the opening's standard plan and principle checks.
 */
export function buildPostMoveExplanation(
  req: CoachRequest,
  findings: PrincipleFinding[]
): string | null {
  const {
    opening,
    targetOpening,
    targetOpeningNotice,
    lastMoveSan,
    lastMoveInBook,
    leftTheory,
    classification,
    centipawnLoss,
    hintLevel,
    topCandidates,
  } = req;

  if (!lastMoveSan && !targetOpeningNotice) return null;

  const isSevereBlunder =
    classification === "Blunder" || (centipawnLoss !== null && centipawnLoss > 250);
  const topFinding = findings[0] ?? null;
  const activeOpening = targetOpening ?? opening;
  const openingName = activeOpening?.name ?? null;

  let raw = "";

  if (targetOpeningNotice && !isSevereBlunder) {
    raw = targetOpeningNotice;
    if (lastMoveInBook && activeOpening) {
      raw += ` Now aligned with ${activeOpening.name}: ${activeOpening.idea.charAt(0).toLowerCase() + activeOpening.idea.slice(1)}`;
    }
  } else if (isSevereBlunder) {
    raw =
      centipawnLoss !== null
        ? `Your last move dropped a major tactical swing (around ${centipawnLoss} cp lost). Pause and check what piece or diagonal just became vulnerable.`
        : "Your last move allowed a major tactical swing. Pause and scan for hanging pieces or forcing threats.";
  } else if (lastMoveInBook && activeOpening) {
    const matchedReply = lastMoveSan
      ? activeOpening.replies.find(
          (r) => r.move.replace(/[!?]+$/g, "") === lastMoveSan.replace(/[!?]+$/g, "")
        )
      : undefined;
    if (matchedReply) {
      raw = `Book plan (${activeOpening.name}): this matches the ${matchedReply.name.toLowerCase()}—${matchedReply.plan.charAt(0).toLowerCase() + matchedReply.plan.slice(1)}`;
    } else {
      raw = `You stayed in ${activeOpening.name} theory, keeping aligned with its core goal: ${activeOpening.idea.charAt(0).toLowerCase() + activeOpening.idea.slice(1)}`;
    }
  } else if (leftTheory && openingName) {
    if (classification === "Mistake" || classification === "Inaccuracy") {
      if (topFinding) {
        raw = `You stepped outside ${openingName} theory, and it introduced a principle concern (${topFinding.label.toLowerCase()}) while losing a bit of momentum.`;
      } else {
        raw = `You left ${openingName} theory early, giving your opponent an easier chance to seize central initiative.`;
      }
    } else if (topFinding) {
      raw = `You deviated from the main ${openingName} path—still playable, though keep an eye on ${topFinding.label.toLowerCase()}.`;
    } else {
      raw = `You stepped outside the main ${openingName} book into a playable sideline. Lean on core principles: center control, piece activity, and king safety.`;
    }
  } else if (topFinding && (classification === "Mistake" || classification === "Inaccuracy")) {
    raw = `That move strayed from opening fundamentals (${topFinding.label.toLowerCase()}), letting your opponent gain a little extra tempo.`;
  } else if (classification === "Best" || classification === "Good") {
    raw = "Solid move that keeps your position harmonious and respects core chess principles.";
  } else {
    raw = "Take a quick check on piece coordination and your opponent's most active reply before proceeding.";
  }

  return enforceAntiSpoiler(
    raw,
    hintLevel,
    topCandidates,
    isSevereBlunder
      ? "Your last move created a serious tactical danger—check undefended pieces and forcing replies right away."
      : openingName
        ? `Compare your move with the core aim of the ${openingName}: harmonize minor pieces, contest the center, and protect your king.`
        : "Focus on core opening principles: contest the center, activate minor pieces, and shelter your king."
  ).message;
}

/**
 * Opening-first, principle-driven deterministic coaching fallback.
 * Uses Stockfish candidates ONLY for Level 3 or severe blunder recovery.
 */
export function generateFallbackCoachResponse(req: CoachRequest): CoachResponse {
  const {
    hintLevel,
    playerColor,
    moves,
    fen,
    opening,
    targetOpening,
    targetOpeningNotice,
    inBook,
    leftTheory,
    evalAfter,
    classification,
    topCandidates,
  } = req;

  const findings = analyzeOpeningPrinciples(moves, playerColor, fen);
  const topFinding = findings[0] ?? null;
  const allowEngine = shouldIncludeEngineCandidates(req);
  const isSevereBlunder =
    classification === "Blunder" || (req.centipawnLoss !== null && req.centipawnLoss > 250);

  const teachOpening = targetOpening ?? opening;
  const targetGuidance = getTargetOpeningGuidance(req);
  const postMoveSummary = buildPostMoveExplanation(req, findings);
  const openingName = teachOpening?.name ?? null;
  const firstReply = teachOpening?.replies[0] ?? null;
  const top = allowEngine ? topCandidates[0] ?? null : null;
  const evalText = formatEvalScore(evalAfter);

  let message = "";
  let suggestedFollowUp = "";

  if (hintLevel === 1) {
    if (isSevereBlunder) {
      message =
        "Pause before attacking: your opponent just gained a sharp tactical chance. Check which piece is undefended and what forcing check or capture matters most.";
    } else if (targetOpening && targetOpening.idea) {
      const safeIdea = enforceAntiSpoiler(
        targetOpening.idea,
        1,
        topCandidates,
        "Focus on central control, rapid minor-piece development, and early king safety."
      ).message;
      const principleAdd =
        topFinding && topFinding.severity === "warning" ? ` ${topFinding.nudge}` : "";
      message = `Target Opening — ${targetOpening.name}: ${safeIdea}${principleAdd} What developing move fits that goal right now?`;
    } else if (topFinding && topFinding.severity === "warning") {
      message = topFinding.nudge;
    } else if (inBook && openingName && teachOpening?.idea) {
      const safeIdea = enforceAntiSpoiler(
        teachOpening.idea,
        1,
        topCandidates,
        "Focus on central control, rapid minor-piece development, and early king safety."
      ).message;
      message = `In the ${openingName}, keep the opening's core purpose in mind: ${safeIdea} Which developing move fits that theme without creating a weakness?`;
    } else if (leftTheory && openingName) {
      message = `You stepped away from the standard ${openingName} path. Before committing to a new plan, check whether every piece is protected and ask which part of your position lags behind.`;
    } else if (topFinding) {
      message = topFinding.nudge;
    } else {
      message =
        "Ask yourself which piece is doing the least work right now and what your opponent hopes to achieve on their next turn before pushing forward.";
    }
    suggestedFollowUp = "Need a narrower focus? Try Level 2: Spotlight.";
  } else if (hintLevel === 2) {
    if (isSevereBlunder && top) {
      const zone = getBoardZoneFromUci(top.uci);
      const role = getPieceRoleFromSan(top.san);
      const roleText =
        role === "king safety (castling structure)" ? "your king's shelter" : `your ${role}`;
      message = `Urgent defensive spotlight on ${zone}: stabilize ${roleText} first to neutralize your opponent's tactical threat.`;
    } else if (targetOpening && firstReply) {
      const sanitizedPlan = enforceAntiSpoiler(
        firstReply.plan,
        2,
        topCandidates,
        "watch for central counterplay and early tactical pressure"
      ).message;
      const habitNote = topFinding ? ` ${topFinding.spotlight}` : "";
      message = `Spotlight for the ${targetOpening.name}: aim for smooth minor-piece coordination and central tension, and anticipate ${firstReply.name.toLowerCase()} (${sanitizedPlan.charAt(0).toLowerCase() + sanitizedPlan.slice(1)}).${habitNote}`;
    } else if (topFinding) {
      const parts = [topFinding.spotlight];
      if (openingName && firstReply) {
        const sanitizedPlan = enforceAntiSpoiler(
          firstReply.plan,
          2,
          topCandidates,
          "watch for central counterplay and early tactical pressure"
        ).message;
        parts.push(
          `In the ${openingName}, watch for your opponent's common idea (${firstReply.name.toLowerCase()}): ${sanitizedPlan.charAt(0).toLowerCase() + sanitizedPlan.slice(1)}`
        );
      }
      message = parts.join(" ");
    } else if (openingName && firstReply) {
      const sanitizedPlan = enforceAntiSpoiler(
        firstReply.plan,
        2,
        topCandidates,
        "stay alert for central counterplay and early tactical pressure"
      ).message;
      message = `Spotlight on the center and minor-piece coordination in the ${openingName}. A common plan to anticipate is ${firstReply.name.toLowerCase()}: ${sanitizedPlan.charAt(0).toLowerCase() + sanitizedPlan.slice(1)}`;
    } else {
      message =
        "Focus on the center and whichever flank holds your uncastled king or least-active minor piece. Ask whether improving coordination there avoids leaving any defender overloaded.";
    }
    suggestedFollowUp = "Want the exact candidate move and engine idea? Click Level 3: Reveal Idea.";
  } else {
    const parts: string[] = [];

    if (targetOpening && targetGuidance) {
      if (targetGuidance.isTargetMoveBlunder && top) {
        parts.push(
          `Watch out: your Target Opening move ${targetGuidance.san} looks like a tactical blunder right now. Consider ${top.san} (${formatEvalScore(top.score)}) instead to stay safe before returning to your ${targetOpening.name} plan.`
        );
      } else {
        const replyList = targetOpening.replies
          .slice(0, 2)
          .map((r) => `${r.move} (${r.name})`)
          .join(", ");

        if (targetGuidance.stage === "entering-line") {
          parts.push(
            `Play ${targetGuidance.san} to enter the ${targetOpening.name} (${targetOpening.eco}). ${targetOpening.idea}`
          );
          if (replyList) {
            parts.push(`Common opponent replies: ${replyList}.`);
          }
        } else {
          parts.push(
            `For the ${targetOpening.name} (${targetOpening.eco}), a standard move here is ${targetGuidance.san} (${targetGuidance.replyName}): ${targetGuidance.plan}`
          );
          if (targetOpening.replies.length > 1) {
            parts.push(`Other book replies: ${replyList}.`);
          }
        }

        // Engine's preferred alternative is ONLY a brief optional side note
        if (
          top &&
          top.san.replace(/[+#!?]+$/g, "") !== targetGuidance.san.replace(/[+#!?]+$/g, "")
        ) {
          parts.push(`Engine also likes ${top.san} (${formatEvalScore(top.score)}).`);
        }
      }
    } else if (top) {
      const candEval = formatEvalScore(top.score);
      const role = getPieceRoleFromSan(top.san);
      const zone = getBoardZoneFromUci(top.uci);
      parts.push(
        `Strongest candidate: ${top.san} (eval ${candEval}). It improves your ${role} around ${zone}, directly resolving the key tension in the position.`
      );
      if (topCandidates.length > 1) {
        const alts = topCandidates
          .slice(1, 3)
          .map((c) => `${c.san} (${formatEvalScore(c.score)})`)
          .join(", ");
        parts.push(`Other solid option(s): ${alts}.`);
      }
      if (teachOpening?.idea) {
        parts.push(`Opening purpose (${teachOpening.name}): ${teachOpening.idea}`);
      } else if (topFinding) {
        parts.push(`Principle priority: ${topFinding.label}.`);
      }
    } else {
      parts.push(
        `The current evaluation is around ${evalText}. Wait a moment for analysis to finish to reveal the concrete candidate move.`
      );
      if (teachOpening?.idea) {
        parts.push(`Opening purpose (${teachOpening.name}): ${teachOpening.idea}`);
      } else if (topFinding) {
        parts.push(`Principle priority: ${topFinding.label}.`);
      }
    }

    message = parts.join(" ");
    suggestedFollowUp =
      targetOpening && targetGuidance
        ? `Play ${targetGuidance.san} on the board to practice the ${targetOpening.name}.`
        : "Think through how your opponent would answer this move before playing it.";
  }

  if (targetOpeningNotice && !postMoveSummary?.includes(targetOpeningNotice)) {
    message = `${targetOpeningNotice} ${message}`;
  }

  const checked = enforceAntiSpoiler(
    message,
    hintLevel,
    topCandidates,
    hintLevel === 1
      ? "Pause and check your opening priorities: central control, active minor pieces, and king safety."
      : "Direct your attention to the center and your least-active minor pieces while keeping an eye on your opponent's counterplay."
  );

  return {
    hintLevel,
    title: getHintTitle(hintLevel),
    message: checked.message,
    postMoveSummary,
    principles: findings.map((f) => f.label),
    targetOpeningName: targetOpening?.name ?? null,
    provider: "fallback",
    spoilerFiltered: checked.spoilerFiltered,
    classification,
    suggestedFollowUp,
  };
}

// --- LLM Prompts (Opening-First & Principle-Driven) ---

export function buildSystemPrompt(
  hintLevel: HintLevel,
  includeEngineCandidates = hintLevel === 3,
  hasTargetOpening = false
): string {
  const base = [
    "You are a warm, practical human chess teacher focused on opening understanding and classical chess principles—NOT a chess engine reciting lines.",
    "Keep your response concise: 2 to 3 crisp sentences of plain prose (no markdown lists, no headings).",
    hasTargetOpening
      ? "A TARGET OPENING is actively selected and compatible with this position. LEAD your coaching with that Target Opening's purpose, move, and plan across ALL hint levels."
      : "Ground Level 1 and Level 2 advice in the opening's purpose, typical plans/traps, and any detected opening-principle habits.",
  ];

  if (hintLevel === 1) {
    return [
      ...base,
      includeEngineCandidates
        ? "A severe blunder occurred, so use the hidden engine context ONLY to identify the general tactical danger—never reveal the move."
        : "No engine moves are supplied on purpose—teach purely from opening purpose and chess principles.",
      "",
      "STRICT ANTI-SPOILER RULE — LEVEL 1 (SUBTLE NUDGE):",
      "- ABSOLUTELY FORBIDDEN: algebraic move notation (examples: Nf3, e5, Bc4, exd5, O-O, Qxd7+), UCI coordinates (e2e4), or ANY specific board square (examples: e4, f7, c6, d5).",
      "- Describe only the positional concept, opening principle, king-safety concern, or undefended-piece motif.",
      "- End with one brief Socratic question.",
    ].join("\n");
  }

  if (hintLevel === 2) {
    return [
      ...base,
      includeEngineCandidates
        ? "A severe blunder occurred, so use the hidden engine context ONLY to spotlight the defensive board area or piece role—never reveal the move or target square."
        : "Teach from the opening's plans, traps, and the detected principle findings.",
      "",
      "STRICT ANTI-SPOILER RULE — LEVEL 2 (SPOTLIGHT):",
      "- ABSOLUTELY FORBIDDEN: algebraic move notation (examples: Nf3, e5, Bc4, exd5, O-O), UCI coordinates (e2e4), or ANY exact board square (examples: e4, f7, c6, d5).",
      "- ALLOWED: name general board zones (center, kingside, queenside, back rank, light/dark squares) and piece types (knight, bishop, rook, queen, king, pawn).",
      "- Mention a typical opponent plan or trap from the opening context when available.",
      "- End with a guiding clue or question.",
    ].join("\n");
  }

  return [
    ...base,
    "",
    "LEVEL 3 (REVEAL IDEA):",
    hasTargetOpening
      ? "- LEAD with the Target Opening's next book move FIRST (in algebraic notation), why it is played, and its typical plan / common opponent replies."
      : "- Name the strongest candidate move (in algebraic notation) and briefly explain WHY it works and what it threatens or prevents.",
    hasTargetOpening
      ? "- Mention Stockfish's preferred alternative ONLY as a brief optional side note (e.g., 'Engine also likes ...'), UNLESS the target move is flagged as a tactical blunder."
      : "- Mention a 2nd candidate briefly only if it clarifies a helpful trade-off.",
  ].join("\n");
}

export function buildUserPrompt(req: CoachRequest): string {
  const findings = analyzeOpeningPrinciples(req.moves, req.playerColor, req.fen);
  const includeEngine = shouldIncludeEngineCandidates(req);
  const postMoveComparison = buildPostMoveExplanation(req, findings);

  const lines: string[] = [
    `Hint Level: ${req.hintLevel} (${getHintTitle(req.hintLevel)})`,
    `Focus: ${req.focusMode === "last-move" ? "Comparing the player's last move to the opening plan and guiding their next move" : "Guiding the player's next move using opening purpose and principles"}`,
    `Player Color: ${req.playerColor === "w" ? "White" : "Black"}`,
    `FEN: ${req.fen}`,
    `Moves so far (SAN): ${req.moves.length > 0 ? req.moves.join(" ") : "(starting position)"}`,
  ];

  if (req.lastMoveSan) {
    lines.push(
      `Last move played: ${req.lastMoveSan} (by ${req.lastMoveSide === "w" ? "White" : "Black"}${req.lastMoveInBook ? ", IN BOOK" : ""})`
    );
  }

  const teachOpening = req.targetOpening ?? req.opening;
  const targetGuidance = getTargetOpeningGuidance(req);
  if (req.targetOpening) {
    lines.push(
      `TARGET OPENING (user actively selected to practice): ${req.targetOpening.eco} ${req.targetOpening.name}`
    );
    if (targetGuidance) {
      lines.push(
        `TARGET OPENING NEXT MOVE (${targetGuidance.stage === "entering-line" ? "recommend FIRST" : "standard reply"}): ${
          req.hintLevel === 3
            ? `${targetGuidance.san} (${targetGuidance.replyName}) — ${targetGuidance.plan}`
            : `DO NOT reveal the move name/square at Level ${req.hintLevel}; teach its plan: ${targetGuidance.plan}`
        }${targetGuidance.isTargetMoveBlunder ? " [WARNING: tactical blunder in this exact position]" : ""}`
      );
    }
  }
  if (req.targetOpeningNotice) {
    lines.push(`Target opening transition note: ${req.targetOpeningNotice}`);
  }
  if (teachOpening) {
    lines.push(
      `Opening: ${teachOpening.eco} ${teachOpening.name} (${req.inBook ? "IN BOOK" : req.leftTheory ? "OUT OF BOOK - diverged from theory" : "OUT OF BOOK"})`
    );
    lines.push(`Opening purpose: ${teachOpening.idea}`);
    if (teachOpening.replies.length > 0) {
      lines.push(
        `Common opponent replies & plans: ${teachOpening.replies
          .map((r) => `${r.name}: ${r.plan}`)
          .join(" | ")}`
      );
    }
  } else {
    lines.push("Opening: Unclassified / Out of book");
  }

  if (findings.length > 0) {
    lines.push(
      `Detected opening-principle findings: ${findings
        .map((f) => `${f.label} (${f.severity}) — ${f.spotlight}`)
        .join(" | ")}`
    );
  } else {
    lines.push("Detected opening-principle findings: None (development looks healthy so far)");
  }

  if (postMoveComparison) {
    lines.push(`Post-move comparison vs. standard plan: ${postMoveComparison}`);
  }

  if (req.classification) {
    lines.push(
      `Move accuracy check (silent engine safety net): ${req.classification}${
        req.centipawnLoss !== null ? ` (~${req.centipawnLoss} cp loss)` : ""
      }`
    );
  }
  lines.push(`Current eval (White perspective): ${formatEvalScore(req.evalAfter)}`);

  // ONLY include Stockfish candidate moves at Level 3 OR during severe blunder recovery
  if (includeEngine && req.topCandidates.length > 0) {
    lines.push(
      `ENGINE CANDIDATES (${
        req.hintLevel === 3
          ? "Allowed for Level 3 Reveal Idea"
          : "BLUNDER RECOVERY ONLY — DO NOT reveal moves or exact squares"
      }): ${req.topCandidates
        .map((c, i) => `#${i + 1} ${c.san} (uci:${c.uci}, eval:${formatEvalScore(c.score)})`)
        .join("; ")}`
    );
  }

  lines.push(
    `Write a natural, principle-driven Level ${req.hintLevel} coaching response now.`
  );

  return lines.join("\n");
}
