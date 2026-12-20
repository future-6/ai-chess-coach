import { describe, it, expect } from "vitest";
import { Chess } from "chess.js";
import {
  findOpeningForReply,
  getAllOpenings,
  getGroupedOpenings,
  isPositionCompatibleWithTarget,
  lookupOpening,
  pickTargetOpeningReply,
} from "@/lib/openingLookup";

describe("openings.json integrity", () => {
  it("contains between 40 and 70 popular openings with valid move sequences and FENs", () => {
    const openings = getAllOpenings();
    expect(openings.length).toBeGreaterThanOrEqual(40);
    expect(openings.length).toBeLessThanOrEqual(70);

    for (const entry of openings) {
      const chess = new Chess();
      for (const san of entry.moves) {
        const res = chess.move(san);
        expect(res, `Invalid move ${san} in ${entry.name}`).not.toBeNull();
      }
      expect(chess.fen()).toBe(entry.fen);
      expect(entry.eco).toMatch(/^[A-E]\d{2}$/);
      expect(entry.replies.length).toBeGreaterThanOrEqual(1);

      for (const reply of entry.replies) {
        const clone = new Chess(entry.fen);
        const mv = clone.move(reply.move);
        expect(mv, `Invalid reply ${reply.move} in ${entry.name}`).not.toBeNull();
      }
    }
  });
});

describe("lookupOpening", () => {
  it("returns in-book starting options when no moves have been played", () => {
    const match = lookupOpening([]);
    expect(match.inBook).toBe(true);
    expect(match.opening).toBeNull();
    expect(match.leftTheory).toBe(false);
    expect(match.nextBookMoves.length).toBeGreaterThan(0);
  });

  it("matches exact popular openings (Italian Game, Sicilian Najdorf, Queen's Gambit)", () => {
    const italian = lookupOpening(["e4", "e5", "Nf3", "Nc6", "Bc4"]);
    expect(italian.inBook).toBe(true);
    expect(italian.opening?.eco).toBe("C50");
    expect(italian.opening?.name).toBe("Italian Game");
    expect(italian.nextBookMoves.some((r) => r.move === "Bc5")).toBe(true);

    const najdorf = lookupOpening([
      "e4",
      "c5",
      "Nf3",
      "d6",
      "d4",
      "cxd4",
      "Nxd4",
      "Nf6",
      "Nc3",
      "a6",
    ]);
    expect(najdorf.inBook).toBe(true);
    expect(najdorf.opening?.eco).toBe("B90");
    expect(najdorf.opening?.name).toContain("Najdorf");

    const qg = lookupOpening(["d4", "d5", "c4"]);
    expect(qg.inBook).toBe(true);
    expect(qg.opening?.eco).toBe("D06");
  });

  it("detects when the player leaves opening theory", () => {
    // Play Italian Game then an offbeat sideline move 3... h6
    const diverged = lookupOpening(["e4", "e5", "Nf3", "Nc6", "Bc4", "h6"]);
    expect(diverged.inBook).toBe(false);
    expect(diverged.leftTheory).toBe(true);
    expect(diverged.opening?.name).toBe("Italian Game");
    expect(diverged.leftTheoryAtPly).toBe(6);
    expect(diverged.divergedMove).toBe("h6");
  });

  it("detects transpositions via normalized FEN", () => {
    // Reach Queen's Gambit Declined via 1. d4 e6 2. c4 d5 instead of 1. d4 d5 2. c4 e6
    const chess = new Chess();
    const moves = ["d4", "e6", "c4", "d5"];
    const fens: string[] = [];
    for (const mv of moves) {
      chess.move(mv);
      fens.push(chess.fen());
    }
    const match = lookupOpening(moves, chess.fen(), fens);
    expect(match.inBook).toBe(true);
    expect(match.viaTransposition).toBe(true);
    expect(match.opening?.name).toBe("Queen's Gambit Declined");
  });

  it("handles completely non-book first moves gracefully", () => {
    const match = lookupOpening(["a4"]);
    expect(match.inBook).toBe(false);
    expect(match.leftTheory).toBe(true);
    expect(match.opening).toBeNull();
    expect(match.leftTheoryAtPly).toBe(1);
    expect(match.divergedMove).toBe("a4");
  });
});

describe("Target Opening helpers", () => {
  it("groups all openings across e4, d4, and flank categories", () => {
    const groups = getGroupedOpenings();
    expect(groups).toHaveLength(3);
    const total = groups.reduce((acc, g) => acc + g.openings.length, 0);
    expect(total).toBe(getAllOpenings().length);
  });

  it("resolves clicked reply chips to the matching OpeningEntry", () => {
    const resolved = findOpeningForReply(["e4"], "c5");
    expect(resolved?.name).toBe("Sicilian Defense");
    expect(resolved?.eco).toBe("B20");

    const italian = findOpeningForReply(["e4", "e5", "Nf3", "Nc6"], "Bc4");
    expect(italian?.name).toBe("Italian Game");
  });

  it("checks position compatibility and picks exact next moves for a Target Opening", () => {
    const italian = getAllOpenings().find((o) => o.name === "Italian Game")!;
    const chess = new Chess();
    chess.move("e4");
    chess.move("e5");
    const fen2 = chess.fen();

    expect(isPositionCompatibleWithTarget(["e4", "e5"], fen2, italian)).toBe(true);
    const aiReply = pickTargetOpeningReply(italian, ["e4", "e5"], fen2);
    expect(aiReply?.san).toBe("Nf3");

    // Advance out of target line
    const offChess = new Chess();
    offChess.move("e4");
    offChess.move("c5");
    expect(isPositionCompatibleWithTarget(["e4", "c5"], offChess.fen(), italian)).toBe(false);
    expect(pickTargetOpeningReply(italian, ["e4", "c5"], offChess.fen())).toBeNull();
  });

  it("picks a documented reply once the game reaches the target opening position", () => {
    const italian = getAllOpenings().find((o) => o.name === "Italian Game")!;
    const pick = pickTargetOpeningReply(italian, italian.moves, italian.fen, () => 0);
    expect(pick).not.toBeNull();
    expect(italian.replies.some((r) => r.move === pick!.san)).toBe(true);
  });
});
