"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import type { Square } from "chess.js";
import { Crown, Cpu, AlertTriangle, CheckCircle2 } from "lucide-react";
import { ChessBoardPanel } from "./ChessBoardPanel";
import { OpeningCard } from "./OpeningCard";
import { CoachPanel } from "./CoachPanel";
import { MoveHistory } from "./MoveHistory";
import { StockfishClient, pickOpeningBookReply } from "@/lib/stockfishWorker";
import {
  lookupOpening,
  isPositionCompatibleWithTarget,
  pickTargetOpeningReply,
} from "@/lib/openingLookup";
import { classifyMove, computeCentipawnLoss } from "@/lib/coachLogic";
import type {
  CoachResponse,
  Difficulty,
  EngineCandidate,
  EngineScore,
  HintLevel,
  MoveClassification,
  MoveRecord,
  OpeningEntry,
  Side,
} from "@/lib/types";

const STARTING_FEN = new Chess().fen();

function uciToSan(fen: string, uci: string): string | null {
  if (uci.length < 4) return null;
  try {
    const temp = new Chess(fen);
    const move = temp.move({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      promotion: uci.length > 4 ? uci[4] : undefined,
    });
    return move ? move.san : null;
  } catch {
    return null;
  }
}

function getGameStatus(fen: string, playerColor: Side, aiThinking: boolean): {
  label: string;
  tone: "neutral" | "active" | "warning" | "ended";
} {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) {
    const loser = chess.turn();
    const playerWon = loser !== playerColor;
    return {
      label: playerWon ? "Checkmate — You win!" : "Checkmate — Stockfish wins",
      tone: "ended",
    };
  }
  if (chess.isStalemate()) return { label: "Draw — Stalemate", tone: "ended" };
  if (chess.isThreefoldRepetition())
    return { label: "Draw — Repetition", tone: "ended" };
  if (chess.isInsufficientMaterial())
    return { label: "Draw — Insufficient material", tone: "ended" };
  if (chess.isDraw()) return { label: "Draw", tone: "ended" };

  if (aiThinking) return { label: "Stockfish is thinking…", tone: "neutral" };
  if (chess.inCheck()) {
    return {
      label: chess.turn() === playerColor ? "Check — Your turn" : "Check!",
      tone: "warning",
    };
  }
  return {
    label: chess.turn() === playerColor ? "Your turn" : "Opponent's turn",
    tone: chess.turn() === playerColor ? "active" : "neutral",
  };
}

export function ChessCoachApp() {
  const [fen, setFen] = useState<string>(STARTING_FEN);
  const [moves, setMoves] = useState<MoveRecord[]>([]);
  const [playerColor, setPlayerColor] = useState<Side>("w");
  const [orientation, setOrientation] = useState<Side>("w");
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");

  const [engineReady, setEngineReady] = useState<boolean>(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [aiThinking, setAiThinking] = useState<boolean>(false);
  const [analyzing, setAnalyzing] = useState<boolean>(false);

  const [currentScore, setCurrentScore] = useState<EngineScore | null>({
    cp: 20,
    mate: null,
  });
  const [currentCandidates, setCurrentCandidates] = useState<EngineCandidate[]>([]);

  // Store cached eval & top candidates keyed by normalized FEN (for accurate before/after delta)
  const evalCacheRef = useRef<
    Map<string, { score: EngineScore; candidates: EngineCandidate[] }>
  >(new Map());

  // Track last evaluated player move for CoachPanel accuracy badge & opening comparison
  const [lastPlayerEval, setLastPlayerEval] = useState<{
    san: string;
    inBook: boolean;
    fenBefore: string;
    evalBefore: EngineScore | null;
    evalAfter: EngineScore | null;
    centipawnLoss: number | null;
    classification: MoveClassification | null;
  } | null>(null);

  // Guided Target Opening state
  const [targetOpening, setTargetOpening] = useState<OpeningEntry | null>(null);
  const targetOpeningRef = useRef<OpeningEntry | null>(null);
  useEffect(() => {
    targetOpeningRef.current = targetOpening;
  }, [targetOpening]);

  // Coach panel state
  const [activeHintLevel, setActiveHintLevel] = useState<HintLevel | null>(null);
  const [coachResponse, setCoachResponse] = useState<CoachResponse | null>(null);
  const [coachLoading, setCoachLoading] = useState<boolean>(false);
  const [coachError, setCoachError] = useState<string | null>(null);

  const stockfishRef = useRef<StockfishClient | null>(null);
  const sessionRef = useRef<number>(0);
  const coachRequestIdRef = useRef<number>(0);

  // Deterministic opening detection from live move history & FENs
  const openingMatch = useMemo(() => {
    const sanList = moves.map((m) => m.san);
    const fenList = moves.map((m) => m.fenAfter);
    return lookupOpening(sanList, fen, fenList);
  }, [moves, fen]);

  const lastMove = useMemo<{ from: Square; to: Square } | null>(() => {
    const last = moves[moves.length - 1];
    if (!last || last.uci.length < 4) return null;
    return {
      from: last.uci.slice(0, 2) as Square,
      to: last.uci.slice(2, 4) as Square,
    };
  }, [moves]);

  const status = useMemo(
    () => getGameStatus(fen, playerColor, aiThinking),
    [fen, playerColor, aiThinking]
  );

  // Initialize Stockfish Web Worker once
  useEffect(() => {
    const client = new StockfishClient();
    stockfishRef.current = client;

    client
      .init()
      .then(() => {
        setEngineReady(true);
        setEngineError(null);
      })
      .catch((err) => {
        console.error("Failed to initialize Stockfish:", err);
        setEngineError(
          "Stockfish WASM failed to start in your browser. Please refresh or try a modern browser."
        );
      });

    return () => {
      client.terminate();
      stockfishRef.current = null;
    };
  }, []);

  // Helper to analyze a position (depth 11, MultiPV 3) and cache results
  const analyzeFen = useCallback(
    async (targetFen: string, sessionId: number, depth = 11) => {
      const client = stockfishRef.current;
      if (!client) return null;

      setAnalyzing(true);
      try {
        const result = await client.analyzePosition(targetFen, depth, 3, 1200);
        if (sessionRef.current !== sessionId) return null;

        const withSan = result.candidates.map((c) => ({
          ...c,
          san: uciToSan(targetFen, c.uci) ?? c.uci,
        }));

        evalCacheRef.current.set(targetFen, {
          score: result.score,
          candidates: withSan,
        });

        setCurrentScore(result.score);
        setCurrentCandidates(withSan);
        return { score: result.score, candidates: withSan };
      } catch (err) {
        console.warn("Analysis skipped:", err);
        return null;
      } finally {
        if (sessionRef.current === sessionId) {
          setAnalyzing(false);
        }
      }
    },
    []
  );

  // Analyze starting position once engine is ready
  useEffect(() => {
    if (!engineReady) return;
    if (moves.length === 0 && playerColor === "w" && fen === STARTING_FEN) {
      analyzeFen(STARTING_FEN, sessionRef.current, 10);
    }
  }, [engineReady, moves.length, playerColor, fen, analyzeFen]);

  // Clear coach feedback when the board advances to a fresh turn
  const resetCoachCard = useCallback(() => {
    coachRequestIdRef.current += 1;
    setActiveHintLevel(null);
    setCoachResponse(null);
    setCoachError(null);
    setCoachLoading(false);
  }, []);

  // Trigger AI opponent move + post-move evaluation
  const runAiTurn = useCallback(
    async (
      fenAfterPlayer: string,
      playerMoveRecord: MoveRecord,
      allMovesAfterPlayer: MoveRecord[],
      evalBeforePlayer: EngineScore | null,
      sessionId: number,
      activeDifficulty: Difficulty
    ) => {
      const client = stockfishRef.current;
      if (!client) return;

      const playerOpeningMatch = lookupOpening(
        allMovesAfterPlayer.map((m) => m.san),
        fenAfterPlayer,
        allMovesAfterPlayer.map((m) => m.fenAfter)
      );

      const chessCheck = new Chess(fenAfterPlayer);
      if (chessCheck.isGameOver()) {
        // Still evaluate the final position for accuracy badge
        const finalAnalysis = await analyzeFen(fenAfterPlayer, sessionId, 10);
        if (sessionRef.current !== sessionId) return;
        const evalAfterPlayer = finalAnalysis?.score ?? null;
        const cpLoss = computeCentipawnLoss(
          evalBeforePlayer,
          evalAfterPlayer,
          playerMoveRecord.side
        );
        const cls = classifyMove(cpLoss);
        setMoves((prev) =>
          prev.map((m) =>
            m.ply === playerMoveRecord.ply
              ? { ...m, evalBefore: evalBeforePlayer, evalAfter: evalAfterPlayer, centipawnLoss: cpLoss, classification: cls }
              : m
          )
        );
        setLastPlayerEval({
          san: playerMoveRecord.san,
          inBook: playerOpeningMatch.inBook,
          fenBefore: playerMoveRecord.fenBefore,
          evalBefore: evalBeforePlayer,
          evalAfter: evalAfterPlayer,
          centipawnLoss: cpLoss,
          classification: cls,
        });
        return;
      }

      setAiThinking(true);
      try {
        // 1. Evaluate position silently right after player's move (eval bar + blunder safety net)
        const afterPlayerAnalysis = await client.analyzePosition(
          fenAfterPlayer,
          9,
          1,
          800
        );
        if (sessionRef.current !== sessionId) return;

        const evalAfterPlayer = afterPlayerAnalysis.score;
        setCurrentScore(evalAfterPlayer);

        const cpLoss = computeCentipawnLoss(
          evalBeforePlayer,
          evalAfterPlayer,
          playerMoveRecord.side
        );
        const cls = classifyMove(cpLoss);

        setMoves((prev) =>
          prev.map((m) =>
            m.ply === playerMoveRecord.ply
              ? {
                  ...m,
                  evalBefore: evalBeforePlayer,
                  evalAfter: evalAfterPlayer,
                  centipawnLoss: cpLoss,
                  classification: cls,
                }
              : m
          )
        );

        setLastPlayerEval({
          san: playerMoveRecord.san,
          inBook: playerOpeningMatch.inBook,
          fenBefore: playerMoveRecord.fenBefore,
          evalBefore: evalBeforePlayer,
          evalAfter: evalAfterPlayer,
          centipawnLoss: cpLoss,
          classification: cls,
        });

        // 2. Prioritize matching reply for active Target Opening, else any documented book reply
        let chosenMoveUci: string | null = null;
        const activeTarget = targetOpeningRef.current;
        let updatedTargetNotice: string | null = null;
        let nextTargetOpening: OpeningEntry | null = activeTarget;

        const playerSans = allMovesAfterPlayer.map((m) => m.san);

        if (activeTarget) {
          const compatible = isPositionCompatibleWithTarget(
            playerSans,
            fenAfterPlayer,
            activeTarget
          );
          if (compatible) {
            const targetPick = pickTargetOpeningReply(
              activeTarget,
              playerSans,
              fenAfterPlayer
            );
            if (targetPick) {
              chosenMoveUci = targetPick.uci;
            } else {
              // Position reached the end of the target line with no legal reply left
              nextTargetOpening =
                playerOpeningMatch.inBook && playerOpeningMatch.opening
                  ? playerOpeningMatch.opening
                  : null;
              updatedTargetNotice = nextTargetOpening
                ? `Completed the ${activeTarget.name} line—continuing with ${nextTargetOpening.name}.`
                : `Completed the ${activeTarget.name} line—now playing freely!`;
              setTargetOpening(nextTargetOpening);
              targetOpeningRef.current = nextTargetOpening;
            }
          } else {
            // Player deviated from Target Opening -> gracefully switch or clear
            if (playerOpeningMatch.inBook && playerOpeningMatch.opening) {
              nextTargetOpening = playerOpeningMatch.opening;
              updatedTargetNotice = `You shifted away from ${activeTarget.name}, so Target Opening switched to ${nextTargetOpening.name}.`;
            } else {
              nextTargetOpening = null;
              updatedTargetNotice = `You left ${activeTarget.name} theory, so Target Opening was cleared.`;
            }
            setTargetOpening(nextTargetOpening);
            targetOpeningRef.current = nextTargetOpening;
          }
        }

        if (!chosenMoveUci) {
          const bookPick = pickOpeningBookReply(playerOpeningMatch, fenAfterPlayer);
          chosenMoveUci = bookPick?.uci ?? null;
        }

        if (!chosenMoveUci) {
          const aiPick = await client.chooseOpponentMove(
            fenAfterPlayer,
            activeDifficulty
          );
          if (sessionRef.current !== sessionId) return;
          chosenMoveUci = aiPick.bestMoveUci;
        }

        if (updatedTargetNotice) {
          // Immediately surface the target opening transition note in the Coach Panel
          setCoachResponse({
            hintLevel: 1,
            title: "Target Opening Updated",
            message: updatedTargetNotice,
            postMoveSummary: updatedTargetNotice,
            targetOpeningName: nextTargetOpening?.name ?? null,
            provider: "fallback",
            spoilerFiltered: false,
            classification: cls,
            suggestedFollowUp: nextTargetOpening
              ? "Click any hint level above for ideas in this line."
              : "Pick another target opening anytime or click a hint level for principle-based coaching.",
          });
        }

        if (!chosenMoveUci) {
          setAiThinking(false);
          return;
        }

        const aiGame = new Chess(fenAfterPlayer);
        const applied = aiGame.move({
          from: chosenMoveUci.slice(0, 2) as Square,
          to: chosenMoveUci.slice(2, 4) as Square,
          promotion: chosenMoveUci.length > 4 ? chosenMoveUci[4] : undefined,
        });
        if (!applied) {
          setAiThinking(false);
          return;
        }

        const newFen = aiGame.fen();
        const aiRecord: MoveRecord = {
          ply: playerMoveRecord.ply + 1,
          moveNumber: Math.floor(playerMoveRecord.ply / 2) + 1,
          side: applied.color,
          san: applied.san,
          uci: `${applied.from}${applied.to}${applied.promotion ?? ""}`,
          fenBefore: fenAfterPlayer,
          fenAfter: newFen,
        };

        setFen(newFen);
        setMoves((prev) => [...prev, aiRecord]);
        setAiThinking(false);

        // 3. Re-analyze the new position silently for the eval bar & Level 3 / blunder recovery
        if (!aiGame.isGameOver()) {
          await analyzeFen(newFen, sessionId, 10);
        }
      } catch (err) {
        console.error("AI turn error:", err);
        if (sessionRef.current === sessionId) {
          setAiThinking(false);
        }
      }
    },
    [analyzeFen]
  );

  // Handle a player's move from the board
  const handlePlayerMove = useCallback(
    (from: Square, to: Square, promotion?: string): boolean => {
      if (aiThinking) return false;
      const game = new Chess(fen);
      if (game.turn() !== playerColor || game.isGameOver()) return false;

      let result;
      try {
        result = game.move({ from, to, promotion });
      } catch {
        return false;
      }
      if (!result) return false;

      const fenBefore = fen;
      const fenAfter = game.fen();
      const cachedBefore = evalCacheRef.current.get(fenBefore)?.score ?? currentScore;

      const ply = moves.length + 1;
      const moveRecord: MoveRecord = {
        ply,
        moveNumber: Math.ceil(ply / 2),
        side: result.color,
        san: result.san,
        uci: `${result.from}${result.to}${result.promotion ?? ""}`,
        fenBefore,
        fenAfter,
        evalBefore: cachedBefore,
      };

      const nextMoves = [...moves, moveRecord];
      setFen(fenAfter);
      setMoves(nextMoves);
      resetCoachCard();

      const sessionId = sessionRef.current;
      void runAiTurn(fenAfter, moveRecord, nextMoves, cachedBefore, sessionId, difficulty);
      return true;
    },
    [fen, playerColor, aiThinking, moves, currentScore, difficulty, resetCoachCard, runAiTurn]
  );

  // Helper to reset the board & play White's opening move when player is Black
  const resetBoard = useCallback(
    (chosenColor: Side, keepTarget: boolean) => {
      sessionRef.current += 1;
      const newSessionId = sessionRef.current;
      stockfishRef.current?.newGame();
      evalCacheRef.current.clear();

      const retainedTarget = keepTarget ? targetOpeningRef.current : null;
      if (!keepTarget) {
        setTargetOpening(null);
        targetOpeningRef.current = null;
      }

      setPlayerColor(chosenColor);
      setOrientation(chosenColor);
      setFen(STARTING_FEN);
      setMoves([]);
      setAiThinking(false);
      setAnalyzing(false);
      setCurrentScore({ cp: 20, mate: null });
      setCurrentCandidates([]);
      setLastPlayerEval(null);
      resetCoachCard();

      // If player chose Black, let White open along Target Opening (or a classic book move)
      if (chosenColor === "b" && engineReady) {
        setAiThinking(true);
        const startBookMatch = lookupOpening([], STARTING_FEN, []);
        const targetPick = retainedTarget
          ? pickTargetOpeningReply(retainedTarget, [], STARTING_FEN)
          : null;
        const bookPick = targetPick
          ? null
          : pickOpeningBookReply(startBookMatch, STARTING_FEN);
        const openingUci = targetPick?.uci ?? bookPick?.uci ?? null;

        const applyWhiteOpening = async (uci: string) => {
          if (sessionRef.current !== newSessionId) {
            setAiThinking(false);
            return;
          }
          const game = new Chess(STARTING_FEN);
          const applied = game.move({
            from: uci.slice(0, 2) as Square,
            to: uci.slice(2, 4) as Square,
            promotion: uci.length > 4 ? uci[4] : undefined,
          });
          if (!applied) {
            setAiThinking(false);
            return;
          }
          const newFen = game.fen();
          setFen(newFen);
          setMoves([
            {
              ply: 1,
              moveNumber: 1,
              side: "w",
              san: applied.san,
              uci: `${applied.from}${applied.to}${applied.promotion ?? ""}`,
              fenBefore: STARTING_FEN,
              fenAfter: newFen,
            },
          ]);
          setAiThinking(false);
          await analyzeFen(newFen, newSessionId, 10);
        };

        if (openingUci) {
          window.setTimeout(() => {
            void applyWhiteOpening(openingUci);
          }, 220);
        } else {
          const client = stockfishRef.current;
          if (client) {
            client
              .chooseOpponentMove(STARTING_FEN, difficulty)
              .then((aiPick) => {
                if (aiPick.bestMoveUci) {
                  return applyWhiteOpening(aiPick.bestMoveUci);
                }
                setAiThinking(false);
              })
              .catch(() => {
                if (sessionRef.current === newSessionId) setAiThinking(false);
              });
          }
        }
      } else if (engineReady) {
        void analyzeFen(STARTING_FEN, newSessionId, 10);
      }
    },
    [difficulty, engineReady, resetCoachCard, analyzeFen]
  );

  // Start Over: resets board/history/feedback, keeps side, difficulty, and active Target Opening
  const handleStartOver = useCallback(() => {
    resetBoard(playerColor, true);
  }, [playerColor, resetBoard]);

  // New Game: fresh game clearing Target Opening too (optionally switching player side)
  const handleNewGame = useCallback(
    (chosenColor: Side = playerColor) => {
      resetBoard(chosenColor, false);
    },
    [playerColor, resetBoard]
  );

  // Undo last full turn (player move + AI reply)
  const handleUndo = useCallback(() => {
    if (moves.length === 0 || aiThinking) return;
    sessionRef.current += 1;
    const newSessionId = sessionRef.current;

    // Pop AI reply + player move when it's player's turn, or just the last move if waiting
    const last = moves[moves.length - 1];
    const popCount = last.side !== playerColor && moves.length >= 2 ? 2 : 1;
    const trimmed = moves.slice(0, moves.length - popCount);
    const targetFen =
      trimmed.length > 0 ? trimmed[trimmed.length - 1].fenAfter : STARTING_FEN;

    setMoves(trimmed);
    setFen(targetFen);
    resetCoachCard();

    // Update last player eval badge from remaining history
    const prevPlayerMove = [...trimmed]
      .reverse()
      .find((m) => m.side === playerColor);
    if (prevPlayerMove && prevPlayerMove.classification) {
      const idx = trimmed.findIndex((m) => m.ply === prevPlayerMove.ply);
      const uptoPlayer = trimmed.slice(0, idx + 1);
      const prevBook = lookupOpening(
        uptoPlayer.map((m) => m.san),
        prevPlayerMove.fenAfter,
        uptoPlayer.map((m) => m.fenAfter)
      );
      setLastPlayerEval({
        san: prevPlayerMove.san,
        inBook: prevBook.inBook,
        fenBefore: prevPlayerMove.fenBefore,
        evalBefore: prevPlayerMove.evalBefore ?? null,
        evalAfter: prevPlayerMove.evalAfter ?? null,
        centipawnLoss: prevPlayerMove.centipawnLoss ?? null,
        classification: prevPlayerMove.classification,
      });
    } else {
      setLastPlayerEval(null);
    }

    const cached = evalCacheRef.current.get(targetFen);
    if (cached) {
      setCurrentScore(cached.score);
      setCurrentCandidates(cached.candidates);
    } else if (engineReady) {
      void analyzeFen(targetFen, newSessionId, 10);
    }
  }, [moves, aiThinking, playerColor, engineReady, resetCoachCard, analyzeFen]);

  // Request a Socratic coaching hint at Level 1, 2, or 3 (optionally overriding target opening)
  const requestCoachHint = useCallback(
    async (
      level: HintLevel,
      targetOverride?: OpeningEntry | null,
      targetNotice: string | null = null
    ) => {
      const reqId = ++coachRequestIdRef.current;
      setActiveHintLevel(level);
      // Immediately clear previous text when switching Target Openings so no stale hint flashes
      if (targetOverride !== undefined) {
        setCoachResponse(null);
      }
      setCoachLoading(true);
      setCoachError(null);

      const effectiveTarget =
        targetOverride !== undefined ? targetOverride : targetOpeningRef.current;

      try {
        const chess = new Chess();
        for (const m of moves) {
          chess.move(m.san);
        }

        const cached = evalCacheRef.current.get(fen);
        let topCands = cached?.candidates ?? currentCandidates;
        let evalNow = cached?.score ?? currentScore;

        // Only block on engine candidate extraction when revealing Level 3 or recovering from a severe blunder
        const needsEngineCandidates =
          level === 3 || lastPlayerEval?.classification === "Blunder";
        if (
          needsEngineCandidates &&
          topCands.length === 0 &&
          engineReady &&
          !chess.isGameOver()
        ) {
          const fresh = await analyzeFen(fen, sessionRef.current, 10);
          if (fresh) {
            topCands = fresh.candidates;
            evalNow = fresh.score;
          }
        }

        const payload = {
          fen,
          pgn: chess.pgn(),
          moves: moves.map((m) => m.san),
          playerColor,
          lastMoveSan: lastPlayerEval?.san ?? null,
          lastMoveSide: lastPlayerEval ? playerColor : null,
          lastMoveInBook: lastPlayerEval?.inBook ?? false,
          lastMoveFenBefore: lastPlayerEval?.fenBefore ?? null,
          opening: openingMatch.opening,
          targetOpening: effectiveTarget,
          targetOpeningNotice: targetNotice,
          inBook: openingMatch.inBook,
          leftTheory: openingMatch.leftTheory,
          evalBefore: lastPlayerEval?.evalBefore ?? null,
          evalAfter: evalNow,
          centipawnLoss: lastPlayerEval?.centipawnLoss ?? null,
          classification: lastPlayerEval?.classification ?? null,
          topCandidates: topCands.slice(0, 3).map((c) => ({
            uci: c.uci,
            san: c.san ?? uciToSan(fen, c.uci) ?? c.uci,
            score: c.score,
          })),
          hintLevel: level,
          focusMode: lastPlayerEval ? "last-move" : "next-move",
        };

        const res = await fetch("/api/coach", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || `Coach API failed (${res.status})`);
        }

        const data = (await res.json()) as CoachResponse;
        if (coachRequestIdRef.current === reqId) {
          setCoachResponse(data);
        }
      } catch (err) {
        if (coachRequestIdRef.current === reqId) {
          setCoachError(
            err instanceof Error
              ? err.message
              : "Could not reach the coach service right now."
          );
        }
      } finally {
        if (coachRequestIdRef.current === reqId) {
          setCoachLoading(false);
        }
      }
    },
    [
      moves,
      fen,
      playerColor,
      currentCandidates,
      currentScore,
      engineReady,
      analyzeFen,
      lastPlayerEval,
      openingMatch,
    ]
  );

  const handleRequestHint = useCallback(
    (level: HintLevel) => {
      void requestCoachHint(level);
    },
    [requestCoachHint]
  );

  // Immediately lock in a Target Opening and refresh the coach panel with zero extra board move
  const handleSelectTargetOpening = useCallback(
    (entry: OpeningEntry) => {
      setTargetOpening(entry);
      targetOpeningRef.current = entry;
      const nextLevel: HintLevel = activeHintLevel ?? 1;
      void requestCoachHint(nextLevel, entry, null);
    },
    [activeHintLevel, requestCoachHint]
  );

  const handleClearTargetOpening = useCallback(() => {
    setTargetOpening(null);
    targetOpeningRef.current = null;
    resetCoachCard();
  }, [resetCoachCard]);

  return (
    <div className="min-h-screen bg-[#0d1015] text-slate-100">
      {/* Compact Header */}
      <header className="sticky top-0 z-20 border-b border-white/[0.06] bg-[#0d1015]/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 h-14">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
              <Crown className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold tracking-tight text-slate-100 leading-tight">
                AI Chess Coach
              </h1>
              <p className="text-[11px] text-slate-400 leading-tight hidden sm:block">
                Stockfish opponent · Opening book · Socratic hints
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Game Status Pill */}
            <span
              className={`rounded-full border px-3 py-1 text-xs font-medium ${
                status.tone === "active"
                  ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-200"
                  : status.tone === "warning"
                    ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                    : status.tone === "ended"
                      ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                      : "border-white/10 bg-white/[0.04] text-slate-300"
              }`}
            >
              {status.label}
            </span>

            {/* Engine Health Indicator */}
            <div
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-slate-400"
              title={engineReady ? "Stockfish WASM running in Web Worker" : "Starting engine worker"}
            >
              {engineReady ? (
                <CheckCircle2 className="h-3 w-3 text-emerald-400" />
              ) : (
                <Cpu className="h-3 w-3 text-amber-400 animate-pulse" />
              )}
              <span>{engineReady ? "Engine ready" : "Loading engine…"}</span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-6xl px-4 sm:px-6 py-5 sm:py-7">
        {engineError && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{engineError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-6 items-start">
          {/* Left / Center: Board + Eval Bar + Controls */}
          <ChessBoardPanel
            fen={fen}
            orientation={orientation}
            playerColor={playerColor}
            difficulty={difficulty}
            lastMove={lastMove}
            engineScore={currentScore}
            analyzing={analyzing}
            aiThinking={aiThinking}
            canUndo={moves.length > 0}
            onPlayerMove={handlePlayerMove}
            onNewGame={handleNewGame}
            onStartOver={handleStartOver}
            onFlipBoard={() => setOrientation((prev) => (prev === "w" ? "b" : "w"))}
            onUndo={handleUndo}
            onDifficultyChange={setDifficulty}
          />

          {/* Right Side Panel */}
          <aside className="flex flex-col gap-4 w-full">
            <OpeningCard
              openingMatch={openingMatch}
              currentMoves={moves.map((m) => m.san)}
              moveCount={moves.length}
              targetOpening={targetOpening}
              onSelectTargetOpening={handleSelectTargetOpening}
              onClearTargetOpening={handleClearTargetOpening}
            />

            <CoachPanel
              activeHintLevel={activeHintLevel}
              coachResponse={coachResponse}
              loading={coachLoading}
              error={coachError}
              lastClassification={lastPlayerEval?.classification ?? null}
              lastCentipawnLoss={lastPlayerEval?.centipawnLoss ?? null}
              lastPlayerMoveSan={lastPlayerEval?.san ?? null}
              analyzingMove={aiThinking}
              disabled={aiThinking || new Chess(fen).isGameOver()}
              onRequestHint={handleRequestHint}
            />

            <MoveHistory moves={moves} />
          </aside>
        </div>
      </main>
    </div>
  );
}
