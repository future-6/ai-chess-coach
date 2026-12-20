"use client";

import { evalToWhitePercentage, formatEvalScore } from "@/lib/coachLogic";
import type { EngineScore, Side } from "@/lib/types";

interface EvalBarProps {
  score: EngineScore | null;
  orientation: Side;
  analyzing?: boolean;
}

export function EvalBar({ score, orientation, analyzing = false }: EvalBarProps) {
  const whitePct = evalToWhitePercentage(score);
  const label = formatEvalScore(score);
  const whiteWinning = (score?.mate !== null && score?.mate !== undefined
    ? score.mate > 0
    : (score?.cp ?? 0) >= 0);

  // If board is flipped (Black at bottom), flip bar fill direction so advantage matches bottom/top side
  const isFlipped = orientation === "b";

  return (
    <div
      className="relative flex flex-col justify-between w-7 sm:w-8 shrink-0 rounded-lg overflow-hidden border border-white/10 bg-[#1e232c] shadow-inner select-none"
      aria-label={`Engine evaluation ${label}`}
      title={`Evaluation (White perspective): ${label}`}
    >
      {/* Top half / dark bar background */}
      <div className="relative flex-1 w-full bg-[#202632]">
        <div
          className="w-full bg-[#e6ebe0] transition-all duration-500 ease-out"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            ...(isFlipped
              ? { top: 0, height: `${whitePct}%` }
              : { bottom: 0, height: `${whitePct}%` }),
          }}
        />
      </div>

      {/* Eval readout anchored to the winning side */}
      <span
        className={`absolute left-0 right-0 text-center font-mono text-[10px] font-semibold tracking-tight px-0.5 py-1 transition-opacity ${
          analyzing ? "opacity-70" : "opacity-100"
        } ${
          isFlipped
            ? whiteWinning
              ? "top-0.5 text-slate-900"
              : "bottom-0.5 text-slate-100"
            : whiteWinning
              ? "bottom-0.5 text-slate-900"
              : "top-0.5 text-slate-100"
        }`}
      >
        {label}
      </span>
    </div>
  );
}
