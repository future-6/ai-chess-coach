import { Chess } from "chess.js";
import openingsData from "@/data/openings.json";
import type { OpeningEntry, OpeningMatch, OpponentReply } from "./types";

const OPENINGS: OpeningEntry[] = openingsData as OpeningEntry[];

/**
 * Strip move clocks and halfmove counter from FEN so transpositions match reliably.
 * Keeps: board placement, active color, castling availability, en passant square.
 */
export function normalizeFen(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  return parts.slice(0, 4).join(" ");
}

// Precompute normalized FEN -> opening lookup map (preferring longer move sequences)
const FEN_MAP = new Map<string, OpeningEntry>();
for (const entry of [...OPENINGS].sort((a, b) => b.moves.length - a.moves.length)) {
  const key = normalizeFen(entry.fen);
  if (!FEN_MAP.has(key)) {
    FEN_MAP.set(key, entry);
  }
}

/**
 * Find next known book continuations extending a matched move sequence.
 */
function findBookContinuations(
  moves: string[],
  matchedOpening: OpeningEntry | null
): OpponentReply[] {
  const results: OpponentReply[] = [];
  const seen = new Set<string>();

  // First include explicit replies from the matched opening when the user is right at its end
  if (matchedOpening && moves.length === matchedOpening.moves.length) {
    for (const reply of matchedOpening.replies) {
      if (!seen.has(reply.move)) {
        seen.add(reply.move);
        results.push(reply);
      }
    }
  }

  // Also inspect deeper openings in the book that extend the current move sequence
  for (const entry of OPENINGS) {
    if (entry.moves.length > moves.length && isPrefix(moves, entry.moves)) {
      const nextMove = entry.moves[moves.length];
      if (!seen.has(nextMove)) {
        seen.add(nextMove);
        results.push({
          move: nextMove,
          name: entry.name,
          plan: entry.idea,
        });
      }
    }
  }

  return results.slice(0, 3);
}

function isPrefix(prefix: string[], full: string[]): boolean {
  if (prefix.length > full.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] !== full[i]) return false;
  }
  return true;
}

/**
 * Clean SAN move strings (remove annotations like !, ?, !!, etc. while preserving +, #, =).
 */
function cleanSan(san: string): string {
  return san.replace(/[!?]+$/g, "").trim();
}

/**
 * Deterministically match the current game state against the opening book.
 * Handles:
 *  - Exact sequence prefix matching (longest match wins)
 *  - Exact FEN transposition matching
 *  - Detecting whether the player is currently "in book" or has "left theory"
 */
export function lookupOpening(
  rawMoves: string[],
  currentFen?: string,
  allFens?: string[]
): OpeningMatch {
  const moves = rawMoves.map(cleanSan).filter(Boolean);

  if (moves.length === 0) {
    return {
      opening: null,
      inBook: true,
      matchedPlies: 0,
      leftTheory: false,
      leftTheoryAtPly: null,
      divergedMove: null,
      viaTransposition: false,
      nextBookMoves: OPENINGS.filter((o) => o.moves.length === 1)
        .slice(0, 3)
        .map((o) => ({ move: o.moves[0], name: o.name, plan: o.idea })),
    };
  }

  // 1. Check exact match (moves exactly equal an opening entry)
  const exactMatches = OPENINGS.filter(
    (entry) => entry.moves.length === moves.length && isPrefix(entry.moves, moves)
  );
  if (exactMatches.length > 0) {
    const opening = exactMatches[0];
    return {
      opening,
      inBook: true,
      matchedPlies: opening.moves.length,
      leftTheory: false,
      leftTheoryAtPly: null,
      divergedMove: null,
      viaTransposition: false,
      nextBookMoves: findBookContinuations(moves, opening),
    };
  }

  // 2. Check if the current moves are a strict prefix of a deeper opening line
  const superLines = OPENINGS.filter(
    (entry) => entry.moves.length > moves.length && isPrefix(moves, entry.moves)
  ).sort((a, b) => a.moves.length - b.moves.length);

  // Also find the deepest opening entry that is a prefix of current moves
  const subLines = OPENINGS.filter(
    (entry) => entry.moves.length < moves.length && isPrefix(entry.moves, moves)
  ).sort((a, b) => b.moves.length - a.moves.length);

  // 3. Check exact FEN transposition match
  if (currentFen) {
    const fenMatch = FEN_MAP.get(normalizeFen(currentFen));
    if (fenMatch) {
      return {
        opening: fenMatch,
        inBook: true,
        matchedPlies: moves.length,
        leftTheory: false,
        leftTheoryAtPly: null,
        divergedMove: null,
        viaTransposition: !isPrefix(fenMatch.moves, moves) || fenMatch.moves.length !== moves.length,
        nextBookMoves: findBookContinuations(moves, fenMatch),
      };
    }
  }

  // If the current moves are still a strict prefix of a known deeper book line, player is still in book
  if (superLines.length > 0) {
    const bestSub = subLines[0] ?? superLines[0];
    return {
      opening: bestSub,
      inBook: true,
      matchedPlies: moves.length,
      leftTheory: false,
      leftTheoryAtPly: null,
      divergedMove: null,
      viaTransposition: false,
      nextBookMoves: findBookContinuations(moves, bestSub),
    };
  }

  // 4. Not an exact match, not a transposition, not a prefix of any deeper line.
  // Check if the last move matches one of the explicit replies of a subLine!
  if (subLines.length > 0) {
    const deepest = subLines[0];
    if (moves.length === deepest.moves.length + 1) {
      const lastMove = moves[moves.length - 1];
      const matchesReply = deepest.replies.some(
        (r) => cleanSan(r.move) === lastMove
      );
      if (matchesReply) {
        return {
          opening: deepest,
          inBook: true,
          matchedPlies: moves.length,
          leftTheory: false,
          leftTheoryAtPly: null,
          divergedMove: null,
          viaTransposition: false,
          nextBookMoves: deepest.replies.filter((r) => cleanSan(r.move) !== lastMove).slice(0, 3),
        };
      }
    }

    // Player has stepped beyond or diverged from the deepest matched opening
    return {
      opening: deepest,
      inBook: false,
      matchedPlies: deepest.moves.length,
      leftTheory: true,
      leftTheoryAtPly: deepest.moves.length + 1,
      divergedMove: moves[deepest.moves.length] ?? null,
      viaTransposition: false,
      nextBookMoves: deepest.replies.slice(0, 3),
    };
  }

  // 5. Fallback: check historical FENs for earlier transpositions that later left theory
  if (allFens && allFens.length > 0) {
    for (let i = allFens.length - 1; i >= 0; i--) {
      const match = FEN_MAP.get(normalizeFen(allFens[i]));
      if (match) {
        return {
          opening: match,
          inBook: false,
          matchedPlies: i,
          leftTheory: true,
          leftTheoryAtPly: i + 1,
          divergedMove: moves[i] ?? null,
          viaTransposition: true,
          nextBookMoves: match.replies.slice(0, 3),
        };
      }
    }
  }

  // 6. Completely out of book from move 1
  return {
    opening: null,
    inBook: false,
    matchedPlies: 0,
    leftTheory: moves.length > 0,
    leftTheoryAtPly: moves.length > 0 ? 1 : null,
    divergedMove: moves[0] ?? null,
    viaTransposition: false,
    nextBookMoves: [],
  };
}

export function getAllOpenings(): OpeningEntry[] {
  return OPENINGS;
}

export interface OpeningGroup {
  label: string;
  openings: OpeningEntry[];
}

/**
 * Group openings cleanly for the compact searchable Target Opening picker.
 */
export function getGroupedOpenings(): OpeningGroup[] {
  const e4: OpeningEntry[] = [];
  const d4: OpeningEntry[] = [];
  const flank: OpeningEntry[] = [];

  for (const entry of OPENINGS) {
    const first = entry.moves[0];
    if (first === "e4") {
      e4.push(entry);
    } else if (first === "d4") {
      d4.push(entry);
    } else {
      flank.push(entry);
    }
  }

  return [
    { label: "1. e4 Openings", openings: e4 },
    { label: "1. d4 Openings", openings: d4 },
    { label: "Flank & Other", openings: flank },
  ];
}

/**
 * Resolve the best matching OpeningEntry when a user clicks a reply/opening chip.
 */
export function findOpeningForReply(
  currentMoves: string[],
  replyMove: string,
  fallbackOpening: OpeningEntry | null = null
): OpeningEntry | null {
  const candidateSeq = [...currentMoves.map(cleanSan).filter(Boolean), cleanSan(replyMove)];

  // Exact match first
  const exact = OPENINGS.find(
    (entry) =>
      entry.moves.length === candidateSeq.length &&
      isPrefix(entry.moves, candidateSeq)
  );
  if (exact) return exact;

  // Shortest deeper line extending this reply
  const deeper = OPENINGS.filter(
    (entry) =>
      entry.moves.length > candidateSeq.length &&
      isPrefix(candidateSeq, entry.moves)
  ).sort((a, b) => a.moves.length - b.moves.length);
  if (deeper.length > 0) return deeper[0];

  // Longest opening that matches inside this line (or fallback)
  const sub = OPENINGS.filter(
    (entry) =>
      entry.moves.length < candidateSeq.length &&
      isPrefix(entry.moves, candidateSeq)
  ).sort((a, b) => b.moves.length - a.moves.length);
  return sub[0] ?? fallbackOpening;
}

/**
 * Determine whether the current position is still compatible with a selected Target Opening.
 */
export function isPositionCompatibleWithTarget(
  rawMoves: string[],
  currentFen: string,
  target: OpeningEntry
): boolean {
  const moves = rawMoves.map(cleanSan).filter(Boolean);
  if (moves.length === 0) return true;

  // Prefix of or exact match with target line
  if (moves.length <= target.moves.length && isPrefix(moves, target.moves)) {
    return true;
  }

  // Matches normalized FEN via transposition
  if (normalizeFen(currentFen) === normalizeFen(target.fen)) {
    return true;
  }

  // Allows 1 move past target.moves when it matches one of the documented replies
  if (
    moves.length === target.moves.length + 1 &&
    isPrefix(target.moves, moves)
  ) {
    const lastMove = moves[moves.length - 1];
    return target.replies.some((r) => cleanSan(r.move) === lastMove);
  }

  return false;
}

/**
 * When the AI plays with a Target Opening locked in, return the legal book move
 * that keeps the game inside that target opening (if one exists).
 */
export function pickTargetOpeningReply(
  target: OpeningEntry,
  rawMoves: string[],
  currentFen: string,
  rng: () => number = Math.random
): { uci: string; san: string; replyName: string } | null {
  const moves = rawMoves.map(cleanSan).filter(Boolean);

  if (!isPositionCompatibleWithTarget(moves, currentFen, target)) {
    return null;
  }

  // Helper to verify legality via chess.js
  const tryMove = (san: string, replyName: string) => {
    try {
      const chess = new Chess(currentFen);
      const mv = chess.move(san);
      if (!mv) return null;
      return {
        uci: `${mv.from}${mv.to}${mv.promotion ?? ""}`,
        san: mv.san,
        replyName,
      };
    } catch {
      return null;
    }
  };

  // Still earlier in the target sequence -> play the exact next book move
  if (moves.length < target.moves.length && isPrefix(moves, target.moves)) {
    const nextSan = target.moves[moves.length];
    return tryMove(nextSan, target.name);
  }

  // Right at the target position (or via transposition) -> pick one of its documented replies
  if (
    moves.length === target.moves.length ||
    normalizeFen(currentFen) === normalizeFen(target.fen)
  ) {
    const legalReplies = target.replies
      .map((r) => tryMove(r.move, r.name))
      .filter((x): x is { uci: string; san: string; replyName: string } => x !== null);
    if (legalReplies.length === 0) return null;
    const idx = Math.min(Math.floor(rng() * legalReplies.length), legalReplies.length - 1);
    return legalReplies[idx];
  }

  return null;
}
