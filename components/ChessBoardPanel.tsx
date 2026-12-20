"use client";

import { useMemo, useState, useEffect } from "react";
import { Chessboard } from "react-chessboard";
import type { Square } from "chess.js";
import { Chess } from "chess.js";
import { RotateCcw, Undo2, ArrowLeftRight } from "lucide-react";
import { EvalBar } from "./EvalBar";
import { DIFFICULTY_CONFIG } from "@/lib/types";
import type { Difficulty, EngineScore, Side } from "@/lib/types";

interface ChessBoardPanelProps {
  fen: string;
  orientation: Side;
  playerColor: Side;
  difficulty: Difficulty;
  lastMove: { from: Square; to: Square } | null;
  engineScore: EngineScore | null;
  analyzing: boolean;
  aiThinking: boolean;
  canUndo: boolean;
  onPlayerMove: (from: Square, to: Square, promotion?: string) => boolean;
  onNewGame: (color?: Side) => void;
  onStartOver: () => void;
  onFlipBoard: () => void;
  onUndo: () => void;
  onDifficultyChange: (d: Difficulty) => void;
}

export function ChessBoardPanel({
  fen,
  orientation,
  playerColor,
  difficulty,
  lastMove,
  engineScore,
  analyzing,
  aiThinking,
  canUndo,
  onPlayerMove,
  onNewGame,
  onStartOver,
  onFlipBoard,
  onUndo,
  onDifficultyChange,
}: ChessBoardPanelProps) {
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Reset selection whenever position changes
  useEffect(() => {
    setSelectedSquare(null);
  }, [fen]);

  const chess = useMemo(() => new Chess(fen), [fen]);
  const isPlayerTurn = chess.turn() === playerColor && !aiThinking && !chess.isGameOver();

  // Compute legal destination squares for the selected piece
  const legalMoveSquares = useMemo(() => {
    if (!selectedSquare || !isPlayerTurn) return new Map<Square, boolean>();
    const moves = chess.moves({ square: selectedSquare, verbose: true });
    const map = new Map<Square, boolean>();
    for (const mv of moves) {
      map.set(mv.to, Boolean(mv.captured));
    }
    return map;
  }, [chess, selectedSquare, isPlayerTurn]);

  // Locate king in check for subtle highlight
  const checkSquare = useMemo<Square | null>(() => {
    if (!chess.inCheck()) return null;
    const turn = chess.turn();
    const board = chess.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const sq = board[r][c];
        if (sq && sq.type === "k" && sq.color === turn) {
          return sq.square;
        }
      }
    }
    return null;
  }, [chess]);

  // Merge custom square highlights using strictly non-shorthand CSS properties
  // (never mix `background` shorthand with `backgroundColor` across rerenders).
  const customSquareStyles = useMemo(() => {
    const styles: Record<string, React.CSSProperties> = {};

    if (lastMove) {
      styles[lastMove.from] = {
        backgroundColor: "rgba(234, 179, 8, 0.28)",
      };
      styles[lastMove.to] = {
        backgroundColor: "rgba(234, 179, 8, 0.38)",
      };
    }

    if (selectedSquare) {
      styles[selectedSquare] = {
        ...(styles[selectedSquare] ?? {}),
        backgroundColor: "rgba(16, 185, 129, 0.38)",
      };
    }

    for (const [sq, isCapture] of legalMoveSquares.entries()) {
      styles[sq] = {
        ...(styles[sq] ?? {}),
        backgroundImage: isCapture
          ? "radial-gradient(circle, rgba(0,0,0,0) 62%, rgba(16, 185, 129, 0.55) 66%, rgba(16, 185, 129, 0.55) 82%, rgba(0,0,0,0) 85%)"
          : "radial-gradient(circle, rgba(16, 185, 129, 0.55) 20%, rgba(0,0,0,0) 24%)",
      };
    }

    if (checkSquare) {
      styles[checkSquare] = {
        ...(styles[checkSquare] ?? {}),
        backgroundImage:
          "radial-gradient(circle, rgba(239, 68, 68, 0.72) 0%, rgba(220, 38, 38, 0.38) 55%, rgba(0,0,0,0) 85%)",
      };
    }

    return styles;
  }, [lastMove, selectedSquare, legalMoveSquares, checkSquare]);

  function handleSquareClick(square: Square) {
    if (!isPlayerTurn) return;

    if (selectedSquare && legalMoveSquares.has(square)) {
      const moved = onPlayerMove(selectedSquare, square, "q");
      if (moved) {
        setSelectedSquare(null);
        return;
      }
    }

    const piece = chess.get(square);
    if (piece && piece.color === playerColor) {
      setSelectedSquare((prev) => (prev === square ? null : square));
    } else {
      setSelectedSquare(null);
    }
  }

  function handlePieceDrop(sourceSquare: Square, targetSquare: Square, piece: string): boolean {
    if (!isPlayerTurn) return false;
    const isPromotion =
      (piece === "wP" && targetSquare[1] === "8") ||
      (piece === "bP" && targetSquare[1] === "1");
    const moved = onPlayerMove(sourceSquare, targetSquare, isPromotion ? "q" : undefined);
    if (moved) setSelectedSquare(null);
    return moved;
  }

  return (
    <div className="flex flex-col gap-3 w-full max-w-[600px] mx-auto lg:mx-0">
      {/* Board + Vertical Eval Bar */}
      <div className="flex items-stretch gap-2.5 sm:gap-3 w-full">
        <EvalBar score={engineScore} orientation={orientation} analyzing={analyzing} />

        <div className="relative flex-1 aspect-square rounded-xl overflow-hidden border border-white/10 shadow-2xl shadow-black/40 bg-[#151922]">
          {mounted ? (
            <Chessboard
              id="ai-chess-coach-board"
              position={fen}
              boardOrientation={orientation === "w" ? "white" : "black"}
              arePiecesDraggable={isPlayerTurn}
              onPieceDrop={handlePieceDrop}
              onSquareClick={handleSquareClick}
              customSquareStyles={customSquareStyles}
              customDarkSquareStyle={{ backgroundColor: "#5e7f5a" }}
              customLightSquareStyle={{ backgroundColor: "#e8ebd8" }}
              customBoardStyle={{ borderRadius: "0.75rem" }}
              animationDuration={180}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">
              Loading board…
            </div>
          )}
        </div>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#151922] px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onStartOver}
            title="Reset board and feedback (keeps side, difficulty, and active Target Opening)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-100 hover:bg-emerald-500/20 transition-colors cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5 text-emerald-400" />
            Start Over
          </button>
          <button
            type="button"
            onClick={() => onNewGame(playerColor)}
            title="Fresh game (resets board, history, coach feedback, and clears Target Opening)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.09] transition-colors cursor-pointer"
          >
            New Game
          </button>
          <button
            type="button"
            onClick={onFlipBoard}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.08] transition-colors cursor-pointer"
            title="Flip board orientation"
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-slate-400" />
            Flip Board
          </button>
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo || aiThinking}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.08] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            title="Undo your last move"
          >
            <Undo2 className="h-3.5 w-3.5 text-slate-400" />
            Undo
          </button>
        </div>

        {/* Difficulty Selector */}
        <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#0f131b] p-0.5">
          {(Object.keys(DIFFICULTY_CONFIG) as Difficulty[]).map((level) => {
            const active = difficulty === level;
            return (
              <button
                key={level}
                type="button"
                onClick={() => onDifficultyChange(level)}
                title={DIFFICULTY_CONFIG[level].description}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-emerald-500/20 text-emerald-200 shadow-sm"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {DIFFICULTY_CONFIG[level].label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Subtle Side Selector */}
      <div className="flex items-center justify-between px-1 text-[11px] text-slate-400">
        <div className="flex items-center gap-2">
          <span>Playing as:</span>
          <button
            type="button"
            onClick={() => onNewGame("w")}
            className={`px-2 py-0.5 rounded border transition-colors cursor-pointer ${
              playerColor === "w"
                ? "border-white/25 bg-slate-100 text-slate-900 font-semibold"
                : "border-white/10 text-slate-400 hover:text-slate-200"
            }`}
          >
            White
          </button>
          <button
            type="button"
            onClick={() => onNewGame("b")}
            className={`px-2 py-0.5 rounded border transition-colors cursor-pointer ${
              playerColor === "b"
                ? "border-white/25 bg-slate-800 text-slate-100 font-semibold"
                : "border-white/10 text-slate-400 hover:text-slate-200"
            }`}
          >
            Black
          </button>
        </div>
        <span className="font-mono text-slate-500">
          {DIFFICULTY_CONFIG[difficulty].description}
        </span>
      </div>
    </div>
  );
}
