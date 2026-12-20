import { describe, it, expect } from "vitest";
import { Chess } from "chess.js";
import { DIFFICULTY_CONFIG } from "@/lib/types";
import type { EngineCandidate } from "@/lib/types";
import {
  pickOpeningBookReply,
  pickSearchDepth,
  selectBeginnerMove,
  selectWeightedCandidate,
} from "@/lib/stockfishWorker";
import { lookupOpening } from "@/lib/openingLookup";

describe("DIFFICULTY_CONFIG", () => {
  it("configures Easy as beginner-friendly, Medium as winnable, and Hard as strong", () => {
    expect(DIFFICULTY_CONFIG.easy.skillLevel).toBe(0);
    expect(DIFFICULTY_CONFIG.easy.depthMin).toBe(1);
    expect(DIFFICULTY_CONFIG.easy.depthMax).toBe(1);
    expect(DIFFICULTY_CONFIG.easy.multiPv).toBe(8);
    expect(DIFFICULTY_CONFIG.easy.moveWeights).toHaveLength(8);
    expect(DIFFICULTY_CONFIG.easy.randomMoveChance).toBeCloseTo(0.35);
    expect(DIFFICULTY_CONFIG.easy.description).toContain("Beginner");

    expect(DIFFICULTY_CONFIG.medium.skillLevel).toBe(5);
    expect(DIFFICULTY_CONFIG.medium.depthMin).toBe(4);
    expect(DIFFICULTY_CONFIG.medium.depthMax).toBe(5);
    expect(DIFFICULTY_CONFIG.medium.multiPv).toBe(3);
    expect(DIFFICULTY_CONFIG.medium.moveWeights).toHaveLength(3);
    expect(DIFFICULTY_CONFIG.medium.randomMoveChance).toBe(0);

    expect(DIFFICULTY_CONFIG.hard.skillLevel).toBe(12);
    expect(DIFFICULTY_CONFIG.hard.depthMin).toBe(9);
    expect(DIFFICULTY_CONFIG.hard.depthMax).toBe(10);
    expect(DIFFICULTY_CONFIG.hard.randomMoveChance).toBe(0);
  });
});

describe("pickSearchDepth", () => {
  it("returns depths within the configured inclusive bounds", () => {
    expect(pickSearchDepth({ depthMin: 1, depthMax: 1 }, () => 0.5)).toBe(1);
    expect(pickSearchDepth({ depthMin: 4, depthMax: 5 }, () => 0.1)).toBe(4);
    expect(pickSearchDepth({ depthMin: 4, depthMax: 5 }, () => 0.7)).toBe(5);
    expect(pickSearchDepth({ depthMin: 9, depthMax: 10 }, () => 0.0)).toBe(9);
    expect(pickSearchDepth({ depthMin: 9, depthMax: 10 }, () => 0.95)).toBe(10);
  });
});

describe("selectWeightedCandidate", () => {
  const candidates: EngineCandidate[] = [
    { uci: "e2e4", score: { cp: 30, mate: null }, pv: ["e2e4"], multipv: 1 },
    { uci: "d2d4", score: { cp: 25, mate: null }, pv: ["d2d4"], multipv: 2 },
    { uci: "c2c4", score: { cp: 18, mate: null }, pv: ["c2c4"], multipv: 3 },
    { uci: "g1f3", score: { cp: 12, mate: null }, pv: ["g1f3"], multipv: 4 },
    { uci: "g2g3", score: { cp: -10, mate: null }, pv: ["g2g3"], multipv: 5 },
    { uci: "b2b3", score: { cp: -20, mate: null }, pv: ["b2b3"], multipv: 6 },
    { uci: "f2f4", score: { cp: -45, mate: null }, pv: ["f2f4"], multipv: 7 },
    { uci: "a2a3", score: { cp: -55, mate: null }, pv: ["a2a3"], multipv: 8 },
  ];

  it("picks across flatter top 8 weights on Easy", () => {
    const weights = DIFFICULTY_CONFIG.easy.moveWeights;
    expect(selectWeightedCandidate(candidates, weights, () => 0.05)?.uci).toBe("e2e4");
    expect(selectWeightedCandidate(candidates, weights, () => 0.3)?.uci).toBe("d2d4");
    expect(selectWeightedCandidate(candidates, weights, () => 0.97)?.uci).toBe("a2a3");
  });

  it("occasionally selects the 2nd-best move on Medium", () => {
    const weights = DIFFICULTY_CONFIG.medium.moveWeights;
    expect(selectWeightedCandidate(candidates, weights, () => 0.2)?.uci).toBe("e2e4");
    expect(selectWeightedCandidate(candidates, weights, () => 0.75)?.uci).toBe("d2d4");
    expect(selectWeightedCandidate(candidates, weights, () => 0.98)?.uci).toBe("c2c4");
  });

  it("handles empty or single candidate lists cleanly", () => {
    expect(selectWeightedCandidate([], [1])).toBeNull();
    expect(selectWeightedCandidate([candidates[0]], [1])?.uci).toBe("e2e4");
  });
});

describe("selectBeginnerMove", () => {
  const startFen = new Chess().fen();
  const candidates: EngineCandidate[] = [
    { uci: "e2e4", score: { cp: 30, mate: null }, pv: ["e2e4"], multipv: 1 },
    { uci: "d2d4", score: { cp: 25, mate: null }, pv: ["d2d4"], multipv: 2 },
    { uci: "c2c4", score: { cp: 18, mate: null }, pv: ["c2c4"], multipv: 3 },
    { uci: "g1f3", score: { cp: 12, mate: null }, pv: ["g1f3"], multipv: 4 },
    { uci: "g2g3", score: { cp: -10, mate: null }, pv: ["g2g3"], multipv: 5 },
    { uci: "b2b3", score: { cp: -20, mate: null }, pv: ["b2b3"], multipv: 6 },
    { uci: "f2f4", score: { cp: -45, mate: null }, pv: ["f2f4"], multipv: 7 },
    { uci: "a2a3", score: { cp: -55, mate: null }, pv: ["a2a3"], multipv: 8 },
  ];

  it("picks from the bottom half of MultiPV when random blunder branch triggers", () => {
    // Call sequence: 0.1 (< 0.35 random chance), 0.2 (< 0.5 bottom-half branch), 0.75 (index in bottom half)
    const seq = [0.1, 0.2, 0.75];
    let i = 0;
    const picked = selectBeginnerMove(startFen, candidates, DIFFICULTY_CONFIG.easy, () => seq[i++]);
    expect(picked.wasRandomBlunderPick).toBe(true);
    expect(["g2g3", "b2b3", "f2f4", "a2a3"]).toContain(picked.uci);
  });

  it("picks a legal random move when random legal branch triggers", () => {
    // Call sequence: 0.1 (< 0.35), 0.8 (>= 0.5 legal random branch), 0.42 (move pick)
    const seq = [0.1, 0.8, 0.42];
    let i = 0;
    const picked = selectBeginnerMove(startFen, candidates, DIFFICULTY_CONFIG.easy, () => seq[i++]);
    expect(picked.wasRandomBlunderPick).toBe(true);
    expect(picked.uci).toBeTruthy();

    const chess = new Chess(startFen);
    expect(
      chess.move({
        from: picked.uci!.slice(0, 2),
        to: picked.uci!.slice(2, 4),
      })
    ).not.toBeNull();
  });

  it("uses flatter weighted MultiPV selection when random branch does not trigger", () => {
    // Call sequence: 0.7 (>= 0.35), 0.05 (top weight)
    const seq = [0.7, 0.05];
    let i = 0;
    const picked = selectBeginnerMove(startFen, candidates, DIFFICULTY_CONFIG.easy, () => seq[i++]);
    expect(picked.wasRandomBlunderPick).toBe(false);
    expect(picked.uci).toBe("e2e4");
  });
});

describe("pickOpeningBookReply", () => {
  it("picks legal documented replies while in book", () => {
    const chess = new Chess();
    chess.move("e4");
    const fen = chess.fen();
    const match = lookupOpening(["e4"], fen, [fen]);
    expect(match.inBook).toBe(true);

    const pick0 = pickOpeningBookReply(match, fen, () => 0);
    const pickLast = pickOpeningBookReply(match, fen, () => 0.99);
    expect(pick0).not.toBeNull();
    expect(pickLast).not.toBeNull();
    expect(match.nextBookMoves.some((r) => r.move === pick0!.san)).toBe(true);
    expect(match.nextBookMoves.some((r) => r.move === pickLast!.san)).toBe(true);

    const verify = new Chess(fen);
    expect(
      verify.move({
        from: pick0!.uci.slice(0, 2),
        to: pick0!.uci.slice(2, 4),
      })
    ).not.toBeNull();
  });

  it("returns null once the game is out of book", () => {
    const chess = new Chess();
    chess.move("a4");
    const fen = chess.fen();
    const match = lookupOpening(["a4"], fen, [fen]);
    expect(match.inBook).toBe(false);
    expect(pickOpeningBookReply(match, fen)).toBeNull();
  });
});
