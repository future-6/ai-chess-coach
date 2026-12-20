"use client";

import { useEffect, useRef } from "react";
import { ScrollText } from "lucide-react";
import type { MoveClassification, MoveRecord } from "@/lib/types";

interface MoveHistoryProps {
  moves: MoveRecord[];
}

const DOT_COLOR: Record<MoveClassification, string> = {
  Best: "bg-emerald-400",
  Good: "bg-sky-400",
  Inaccuracy: "bg-amber-400",
  Mistake: "bg-orange-400",
  Blunder: "bg-rose-500",
};

export function MoveHistory({ moves }: MoveHistoryProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [moves.length]);

  // Group plies into full-move pairs
  const rows: Array<{ moveNumber: number; white?: MoveRecord; black?: MoveRecord }> = [];
  for (let i = 0; i < moves.length; i += 2) {
    rows.push({
      moveNumber: Math.floor(i / 2) + 1,
      white: moves[i],
      black: moves[i + 1],
    });
  }

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#151922] flex flex-col min-h-[160px] max-h-[240px] shadow-sm">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/[0.06]">
        <div className="flex items-center gap-2">
          <ScrollText className="h-3.5 w-3.5 text-slate-400" />
          <h2 className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Move History
          </h2>
        </div>
        <span className="font-mono text-[11px] text-slate-500">
          {moves.length} {moves.length === 1 ? "ply" : "plies"}
        </span>
      </div>

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-2 py-1.5 thin-scrollbar"
      >
        {rows.length === 0 ? (
          <div className="flex h-full min-h-[100px] items-center justify-center text-xs text-slate-500">
            Play a move to start the game
          </div>
        ) : (
          <table className="w-full text-xs border-collapse">
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.moveNumber}
                  className="odd:bg-white/[0.02] rounded"
                >
                  <td className="w-9 py-1 pl-2 font-mono text-slate-500 select-none">
                    {row.moveNumber}.
                  </td>
                  <td className="py-1 px-2 font-mono font-medium text-slate-100">
                    {row.white ? (
                      <span className="inline-flex items-center gap-1.5">
                        {row.white.san}
                        {row.white.classification && (
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${DOT_COLOR[row.white.classification]}`}
                            title={`${row.white.classification}${
                              row.white.centipawnLoss !== null &&
                              row.white.centipawnLoss !== undefined
                                ? ` (${row.white.centipawnLoss} cp loss)`
                                : ""
                            }`}
                          />
                        )}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-1 px-2 font-mono font-medium text-slate-200">
                    {row.black ? (
                      <span className="inline-flex items-center gap-1.5">
                        {row.black.san}
                        {row.black.classification && (
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${DOT_COLOR[row.black.classification]}`}
                            title={`${row.black.classification}${
                              row.black.centipawnLoss !== null &&
                              row.black.centipawnLoss !== undefined
                                ? ` (${row.black.centipawnLoss} cp loss)`
                                : ""
                            }`}
                          />
                        )}
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
