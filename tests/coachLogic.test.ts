import { describe, it, expect } from "vitest";
import { Chess } from "chess.js";
import {
  analyzeOpeningPrinciples,
  buildPostMoveExplanation,
  buildSystemPrompt,
  buildUserPrompt,
  classifyMove,
  computeCentipawnLoss,
  containsSpoiler,
  enforceAntiSpoiler,
  evalToWhitePercentage,
  formatEvalScore,
  generateFallbackCoachResponse,
  shouldIncludeEngineCandidates,
} from "@/lib/coachLogic";
import type { CoachRequest } from "@/lib/types";

describe("computeCentipawnLoss", () => {
  it("calculates positive loss for White when eval drops", () => {
    const loss = computeCentipawnLoss(
      { cp: 80, mate: null },
      { cp: -120, mate: null },
      "w"
    );
    expect(loss).toBe(200);
  });

  it("calculates positive loss for Black when White's eval improves", () => {
    const loss = computeCentipawnLoss(
      { cp: 20, mate: null },
      { cp: 190, mate: null },
      "b"
    );
    expect(loss).toBe(170);
  });

  it("clamps negative loss (depth improvements) to 0", () => {
    const loss = computeCentipawnLoss(
      { cp: 50, mate: null },
      { cp: 90, mate: null },
      "w"
    );
    expect(loss).toBe(0);
  });

  it("handles mate scores safely", () => {
    const loss = computeCentipawnLoss(
      { cp: null, mate: 3 },
      { cp: 150, mate: null },
      "w"
    );
    expect(loss).not.toBeNull();
    expect(loss!).toBeGreaterThan(250);
    expect(classifyMove(loss)).toBe("Blunder");
  });
});

describe("classifyMove", () => {
  it("maps centipawn loss ranges accurately", () => {
    expect(classifyMove(0)).toBe("Best");
    expect(classifyMove(20)).toBe("Best");
    expect(classifyMove(35)).toBe("Good");
    expect(classifyMove(50)).toBe("Good");
    expect(classifyMove(75)).toBe("Inaccuracy");
    expect(classifyMove(150)).toBe("Mistake");
    expect(classifyMove(300)).toBe("Blunder");
    expect(classifyMove(null)).toBeNull();
  });
});

describe("eval formatting and bar scaling", () => {
  it("formats centipawns and mates correctly", () => {
    expect(formatEvalScore({ cp: 0, mate: null })).toBe("0.0");
    expect(formatEvalScore({ cp: 135, mate: null })).toBe("+1.4");
    expect(formatEvalScore({ cp: -82, mate: null })).toBe("-0.8");
    expect(formatEvalScore({ cp: null, mate: 4 })).toBe("M4");
    expect(formatEvalScore({ cp: null, mate: -2 })).toBe("-M2");
  });

  it("scales White advantage smoothly between 2 and 98 percent", () => {
    expect(evalToWhitePercentage({ cp: 0, mate: null })).toBe(50);
    expect(evalToWhitePercentage({ cp: 300, mate: null })).toBeGreaterThan(70);
    expect(evalToWhitePercentage({ cp: -300, mate: null })).toBeLessThan(30);
    expect(evalToWhitePercentage({ cp: null, mate: 1 })).toBe(98);
    expect(evalToWhitePercentage({ cp: null, mate: -1 })).toBe(2);
  });
});

describe("opening-first engine gating", () => {
  it("excludes engine candidates at Levels 1 & 2 unless there is a severe blunder", () => {
    expect(
      shouldIncludeEngineCandidates({
        hintLevel: 1,
        classification: "Good",
        centipawnLoss: 30,
      })
    ).toBe(false);
    expect(
      shouldIncludeEngineCandidates({
        hintLevel: 2,
        classification: "Inaccuracy",
        centipawnLoss: 80,
      })
    ).toBe(false);
    expect(
      shouldIncludeEngineCandidates({
        hintLevel: 2,
        classification: "Mistake",
        centipawnLoss: 180,
      })
    ).toBe(false);
    expect(
      shouldIncludeEngineCandidates({
        hintLevel: 1,
        classification: "Blunder",
        centipawnLoss: 320,
      })
    ).toBe(true);
    expect(
      shouldIncludeEngineCandidates({
        hintLevel: 2,
        classification: null,
        centipawnLoss: 310,
      })
    ).toBe(true);
    expect(
      shouldIncludeEngineCandidates({
        hintLevel: 3,
        classification: "Best",
        centipawnLoss: 0,
      })
    ).toBe(true);
  });

  it("omits ENGINE CANDIDATES from Level 1 & 2 prompts for normal positions", () => {
    const req: CoachRequest = {
      fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
      pgn: "1. e4 e5",
      moves: ["e4", "e5"],
      playerColor: "w",
      lastMoveSan: "e4",
      lastMoveSide: "w",
      lastMoveInBook: true,
      opening: {
        eco: "C20",
        name: "Open Game",
        moves: ["e4", "e5"],
        pgn: "1. e4 e5",
        fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
        idea: "Both sides contest the center classically.",
        replies: [
          {
            move: "Nf3",
            name: "King's Knight Opening",
            plan: "Develop with tempo by putting immediate pressure on Black's central pawn.",
          },
        ],
      },
      inBook: true,
      leftTheory: false,
      evalBefore: { cp: 20, mate: null },
      evalAfter: { cp: 25, mate: null },
      centipawnLoss: 0,
      classification: "Best",
      topCandidates: [
        { uci: "g1f3", san: "Nf3", score: { cp: 25, mate: null } },
      ],
      hintLevel: 1,
      focusMode: "next-move",
    };

    expect(buildUserPrompt(req)).not.toContain("ENGINE CANDIDATES");
    expect(buildUserPrompt({ ...req, hintLevel: 2 })).not.toContain("ENGINE CANDIDATES");
    expect(buildUserPrompt({ ...req, hintLevel: 3 })).toContain("ENGINE CANDIDATES");
    expect(buildUserPrompt({ ...req, hintLevel: 3 })).toContain("Nf3");
    expect(
      buildUserPrompt({ ...req, hintLevel: 1, classification: "Blunder", centipawnLoss: 350 })
    ).toContain("BLUNDER RECOVERY ONLY");
  });
});

describe("analyzeOpeningPrinciples", () => {
  function playMoves(moves: string[]): string {
    const chess = new Chess();
    for (const mv of moves) chess.move(mv);
    return chess.fen();
  }

  it("detects moving the same piece twice early", () => {
    const moves = ["e4", "e5", "Nf3", "Nc6", "Ng5", "Nf6"];
    const findings = analyzeOpeningPrinciples(moves, "w", playMoves(moves));
    expect(findings.some((f) => f.id === "moved-piece-twice")).toBe(true);
  });

  it("detects early queen sortie while minors are undeveloped", () => {
    const moves = ["e4", "e5", "Qh5", "Nc6"];
    const findings = analyzeOpeningPrinciples(moves, "w", playMoves(moves));
    expect(findings.some((f) => f.id === "early-queen")).toBe(true);
  });

  it("detects delayed castling on move 5+", () => {
    const moves = ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "d3", "Nf6", "Nc3", "d6"];
    const findings = analyzeOpeningPrinciples(moves, "w", playMoves(moves));
    expect(findings.some((f) => f.id === "delayed-castling")).toBe(true);
  });

  it("detects blocked bishop behind central pawns", () => {
    const moves = ["d3", "e5", "e3", "Nf6", "a3", "d5"];
    const findings = analyzeOpeningPrinciples(moves, "w", playMoves(moves));
    expect(findings.some((f) => f.id === "blocked-bishop")).toBe(true);
  });

  it("detects neglecting the center via flank pawn pushes", () => {
    const moves = ["a4", "e5", "h4", "d5"];
    const findings = analyzeOpeningPrinciples(moves, "w", playMoves(moves));
    expect(findings.some((f) => f.id === "neglected-center")).toBe(true);
  });

  it("keeps every principle nudge and spotlight strictly anti-spoiler safe", () => {
    const scenarios = [
      ["e4", "e5", "Nf3", "Nc6", "Ng5", "Nf6", "Qh5", "d6"],
      ["a4", "e5", "h4", "d5", "b3", "Nf6", "d3", "Nc6"],
    ];
    for (const moves of scenarios) {
      const findings = analyzeOpeningPrinciples(moves, "w", playMoves(moves));
      for (const f of findings) {
        expect(containsSpoiler(f.nudge, 1), `Spoiler in nudge: ${f.nudge}`).toBe(false);
        expect(
          containsSpoiler(f.spotlight, 2),
          `Spoiler in spotlight: ${f.spotlight}`
        ).toBe(false);
      }
    }
  });
});

describe("anti-spoiler enforcement", () => {
  const hiddenCandidates = [
    { san: "Nf3", uci: "g1f3" },
    { san: "Bc4", uci: "f1c4" },
  ];

  it("detects algebraic moves, squares, castling, and UCI leaks at Level 1 & 2", () => {
    expect(containsSpoiler("Try developing Nf3 right away.", 1, hiddenCandidates)).toBe(true);
    expect(containsSpoiler("Control the e5 square early.", 1, hiddenCandidates)).toBe(true);
    expect(containsSpoiler("Consider playing g1f3.", 2, hiddenCandidates)).toBe(true);
    expect(containsSpoiler("You should castle O-O soon.", 2, hiddenCandidates)).toBe(true);
    expect(containsSpoiler("Watch out for exd5!", 1, hiddenCandidates)).toBe(true);
  });

  it("allows clean positional nudges without false positives", () => {
    expect(
      containsSpoiler(
        "Before pushing forward, check which piece in the center is undefended.",
        1,
        hiddenCandidates
      )
    ).toBe(false);
    expect(
      containsSpoiler(
        "Focus on the kingside and consider how your knight can join the central fight.",
        2,
        hiddenCandidates
      )
    ).toBe(false);
  });

  it("allows full move explanations at Level 3", () => {
    expect(
      containsSpoiler("Play Nf3 (g1f3) to develop with tempo against e5.", 3, hiddenCandidates)
    ).toBe(false);
  });

  it("replaces leaked text with safe fallback at Level 1 and flags spoilerFiltered", () => {
    const result = enforceAntiSpoiler(
      "You should play Nf3 immediately to attack e5.",
      1,
      hiddenCandidates,
      "Check which piece in the center is currently undefended before pushing forward."
    );
    expect(result.spoilerFiltered).toBe(true);
    expect(result.message).toBe(
      "Check which piece in the center is currently undefended before pushing forward."
    );
  });

  it("builds opening-first anti-spoiler system prompts", () => {
    expect(buildSystemPrompt(1, false)).toMatch(/ABSOLUTELY FORBIDDEN/i);
    expect(buildSystemPrompt(1, false)).toMatch(/No engine moves are supplied/i);
    expect(buildSystemPrompt(2, false)).toMatch(/board zones/i);
    expect(buildSystemPrompt(3, true)).toMatch(/strongest candidate move/i);
  });
});

describe("post-move explanation & fallback coach", () => {
  const baseRequest: CoachRequest = {
    fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
    pgn: "1. e4 e5",
    moves: ["e4", "e5"],
    playerColor: "w",
    lastMoveSan: "e4",
    lastMoveSide: "w",
    lastMoveInBook: true,
    opening: {
      eco: "C20",
      name: "Open Game",
      moves: ["e4", "e5"],
      pgn: "1. e4 e5",
      fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
      idea: "Both sides contest the center classically.",
      replies: [
        {
          move: "Nf3",
          name: "King's Knight Opening",
          plan: "Develop with tempo by putting immediate pressure on Black's central pawn.",
        },
      ],
    },
    inBook: true,
    leftTheory: false,
    evalBefore: { cp: 20, mate: null },
    evalAfter: { cp: 25, mate: null },
    centipawnLoss: 0,
    classification: "Best",
    topCandidates: [
      { uci: "g1f3", san: "Nf3", score: { cp: 25, mate: null } },
      { uci: "f1c4", san: "Bc4", score: { cp: 15, mate: null } },
    ],
    hintLevel: 1,
    focusMode: "next-move",
  };

  it("explains how a book move aligns with the opening plan", () => {
    const summary = buildPostMoveExplanation(baseRequest, []);
    expect(summary).toContain("Open Game");
    expect(summary?.toLowerCase()).toContain("contest the center");
  });

  it("never spoils moves or squares at Level 1 or Level 2", () => {
    const level1 = generateFallbackCoachResponse({ ...baseRequest, hintLevel: 1 });
    expect(level1.provider).toBe("fallback");
    expect(level1.postMoveSummary).toBeTruthy();
    expect(containsSpoiler(level1.message, 1, baseRequest.topCandidates)).toBe(false);

    const level2 = generateFallbackCoachResponse({ ...baseRequest, hintLevel: 2 });
    expect(level2.provider).toBe("fallback");
    expect(containsSpoiler(level2.message, 2, baseRequest.topCandidates)).toBe(false);
    expect(level2.message).toContain("Open Game");
  });

  it("reveals the best candidate move and idea at Level 3", () => {
    const level3 = generateFallbackCoachResponse({ ...baseRequest, hintLevel: 3 });
    expect(level3.message).toContain("Nf3");
    expect(level3.message).toContain("Bc4");
  });

  it("coaches an actively selected Target Opening without spoiling moves at Levels 1 & 2", () => {
    const italianTarget = {
      eco: "C50",
      name: "Italian Game",
      moves: ["e4", "e5", "Nf3", "Nc6", "Bc4"],
      pgn: "1. e4 e5 2. Nf3 Nc6 3. Bc4",
      fen: "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
      idea: "Develop swiftly, contest the center, and pressure the vulnerable pawn guarding Black's king.",
      replies: [
        {
          move: "Bc5",
          name: "Giuoco Piano",
          plan: "Develop symmetrically and fight for central control and safe castling.",
        },
      ],
    };

    const l1 = generateFallbackCoachResponse({
      ...baseRequest,
      targetOpening: italianTarget,
      hintLevel: 1,
    });
    expect(l1.targetOpeningName).toBe("Italian Game");
    expect(l1.message).toContain("Italian Game");
    expect(containsSpoiler(l1.message, 1, baseRequest.topCandidates)).toBe(false);

    const l2 = generateFallbackCoachResponse({
      ...baseRequest,
      targetOpening: italianTarget,
      targetOpeningNotice: "You stepped away from Sicilian Defense.",
      hintLevel: 2,
    });
    expect(l2.message).toContain("Italian Game");
    expect(l2.postMoveSummary).toContain("Sicilian Defense");
    expect(containsSpoiler(l2.message, 2, baseRequest.topCandidates)).toBe(false);
  });

  it("leads with d4 (not e4) at Level 3 for Target: A40 Queen's Pawn Opening from starting position", () => {
    const startFen = new Chess().fen();
    const queensPawn = {
      eco: "A40",
      name: "Queen's Pawn Opening",
      moves: ["d4"],
      pgn: "1. d4",
      fen: "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1",
      idea: "Claim protected central space immediately; unlike the king's pawn, this pawn starts defended by the queen.",
      replies: [
        {
          move: "d5",
          name: "Closed Game",
          plan: "Stop White from building a free central duo and stake out equal space.",
        },
        {
          move: "Nf6",
          name: "Indian Defense",
          plan: "Prevent immediate central expansion flexibly while keeping structures fluid.",
        },
      ],
    };

    const req: CoachRequest = {
      fen: startFen,
      pgn: "",
      moves: [],
      playerColor: "w",
      lastMoveSan: null,
      lastMoveSide: null,
      opening: null,
      targetOpening: queensPawn,
      inBook: true,
      leftTheory: false,
      evalBefore: null,
      evalAfter: { cp: 30, mate: null },
      centipawnLoss: null,
      classification: null,
      topCandidates: [
        { uci: "e2e4", san: "e4", score: { cp: 50, mate: null } },
        { uci: "c2c4", san: "c4", score: { cp: 30, mate: null } },
        { uci: "d2d4", san: "d4", score: { cp: 30, mate: null } },
      ],
      hintLevel: 3,
      focusMode: "next-move",
    };

    const res = generateFallbackCoachResponse(req);
    expect(res.targetOpeningName).toBe("Queen's Pawn Opening");
    // Must lead with d4 BEFORE mentioning e4!
    expect(res.message).toMatch(/^Play d4\b/);
    expect(res.message.indexOf("d4")).toBeLessThan(res.message.indexOf("e4"));
    expect(res.message).toContain("Engine also likes e4");
    expect(res.message).toContain("d5 (Closed Game)");

    // Prompt must instruct LLM to lead with d4 too
    const sysPrompt = buildSystemPrompt(3, true, true);
    expect(sysPrompt).toMatch(/LEAD with the Target Opening/i);
    const userPrompt = buildUserPrompt(req);
    expect(userPrompt).toContain("TARGET OPENING NEXT MOVE (recommend FIRST): d4");
  });

  it("handles 1. e4 e5 (C20 Open Game) with targetOpening: null at Level 3 cleanly", async () => {
    const { POST } = await import("@/app/api/coach/route");
    const request = new Request("http://localhost:3000/api/coach", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...baseRequest,
        targetOpening: null,
        hintLevel: 3,
        focusMode: "last-move",
      }),
    });

    const response = await POST(request);
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.hintLevel).toBe(3);
    expect(data.title).toBe("Reveal Idea");
    expect(data.targetOpeningName).toBeNull();
    expect(data.message).toContain("Nf3");
    expect(data.message).toContain("Open Game");
    expect(data.provider).toBe("fallback");
  });
});
