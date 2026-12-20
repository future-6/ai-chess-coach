"use client";

import { useMemo, useState } from "react";
import {
  BookOpen,
  GitBranch,
  Compass,
  Target,
  X,
  ChevronDown,
  Search,
} from "lucide-react";
import {
  findOpeningForReply,
  getGroupedOpenings,
} from "@/lib/openingLookup";
import type { OpeningEntry, OpeningMatch, OpponentReply } from "@/lib/types";

interface OpeningCardProps {
  openingMatch: OpeningMatch;
  currentMoves: string[];
  moveCount: number;
  targetOpening: OpeningEntry | null;
  onSelectTargetOpening: (opening: OpeningEntry) => void;
  onClearTargetOpening: () => void;
}

export function OpeningCard({
  openingMatch,
  currentMoves,
  moveCount,
  targetOpening,
  onSelectTargetOpening,
  onClearTargetOpening,
}: OpeningCardProps) {
  const [selectedReply, setSelectedReply] = useState<OpponentReply | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const groupedOpenings = useMemo(() => getGroupedOpenings(), []);
  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return groupedOpenings;
    return groupedOpenings
      .map((group) => ({
        ...group,
        openings: group.openings.filter(
          (o) =>
            o.name.toLowerCase().includes(q) ||
            o.eco.toLowerCase().includes(q) ||
            o.pgn.toLowerCase().includes(q)
        ),
      }))
      .filter((g) => g.openings.length > 0);
  }, [groupedOpenings, searchQuery]);

  const {
    opening,
    inBook,
    leftTheory,
    leftTheoryAtPly,
    divergedMove,
    viaTransposition,
    nextBookMoves,
  } = openingMatch;

  // Prefer displaying the locked Target Opening's details when active
  const displayOpening = targetOpening ?? opening;

  const activeReply =
    selectedReply &&
    nextBookMoves.some((r) => r.move === selectedReply.move)
      ? selectedReply
      : nextBookMoves[0] ?? null;

  const badgeText =
    moveCount === 0
      ? "Starting Book"
      : inBook
        ? "In Book"
        : "Out of Book";

  const badgeStyle =
    moveCount === 0
      ? "bg-slate-500/15 text-slate-300 border-slate-500/30"
      : inBook
        ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
        : "bg-amber-500/15 text-amber-300 border-amber-500/30";

  function handleChipClick(reply: OpponentReply) {
    setSelectedReply(reply);
    const resolved = findOpeningForReply(currentMoves, reply.move, opening);
    if (resolved) {
      onSelectTargetOpening(resolved);
    }
  }

  function handlePickOpening(entry: OpeningEntry) {
    onSelectTargetOpening(entry);
    setPickerOpen(false);
    setSearchQuery("");
  }

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#151922] p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-400">
            <BookOpen className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Opening
              </span>
              {displayOpening?.eco && (
                <span className="rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-300">
                  {displayOpening.eco}
                </span>
              )}
              {viaTransposition && !targetOpening && (
                <span
                  className="inline-flex items-center gap-0.5 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300"
                  title="Reached via transposition"
                >
                  <GitBranch className="h-2.5 w-2.5" />
                  Transp.
                </span>
              )}
            </div>
            <h2 className="truncate text-sm font-semibold text-slate-100">
              {displayOpening
                ? displayOpening.name
                : moveCount === 0
                  ? "Choose your first move"
                  : "Unclassified Opening"}
            </h2>
          </div>
        </div>

        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badgeStyle}`}
        >
          {badgeText}
        </span>
      </div>

      {/* Active Target Opening Badge */}
      {targetOpening && (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-100">
          <div className="flex items-center gap-1.5 min-w-0">
            <Target className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span className="truncate">
              <span className="font-semibold text-emerald-300">Teaching:</span>{" "}
              {targetOpening.name}
            </span>
          </div>
          <button
            type="button"
            onClick={onClearTargetOpening}
            className="shrink-0 rounded p-0.5 text-emerald-300/80 hover:bg-emerald-500/20 hover:text-emerald-100 transition-colors cursor-pointer"
            title="Clear target opening"
            aria-label="Clear target opening"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {displayOpening?.idea && (
        <p className="mt-2.5 text-xs leading-relaxed text-slate-300">
          {displayOpening.idea}
        </p>
      )}

      {leftTheory && leftTheoryAtPly !== null && (
        <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-amber-500/20 bg-amber-500/[0.07] px-2.5 py-1.5 text-[11px] text-amber-200/90">
          <Compass className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>
            Left theory at move{" "}
            <strong className="font-mono font-semibold">
              {Math.ceil(leftTheoryAtPly / 2)}
              {leftTheoryAtPly % 2 === 1 ? "." : "..."}
            </strong>
            {divergedMove ? (
              <>
                {" "}
                (<span className="font-mono">{divergedMove}</span>)
              </>
            ) : null}
          </span>
        </div>
      )}

      {/* Searchable Target Opening Picker */}
      <div className="mt-3 relative">
        <button
          type="button"
          onClick={() => setPickerOpen((prev) => !prev)}
          className="w-full flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#0f131b] px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/[0.05] transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5 truncate">
            <Target className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">
              {targetOpening
                ? `Target: ${targetOpening.eco} ${targetOpening.name}`
                : "Choose target opening to practice…"}
            </span>
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
              pickerOpen ? "rotate-180" : ""
            }`}
          />
        </button>

        {pickerOpen && (
          <div className="mt-1.5 rounded-lg border border-white/10 bg-[#0f131b] shadow-xl overflow-hidden">
            <div className="flex items-center gap-1.5 border-b border-white/[0.07] px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 text-slate-500 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search opening or ECO (e.g. Sicilian, D02)…"
                className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                autoFocus
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="text-slate-500 hover:text-slate-300 cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <div className="max-h-52 overflow-y-auto thin-scrollbar p-1">
              {filteredGroups.length === 0 ? (
                <div className="py-4 text-center text-[11px] text-slate-500">
                  No matching openings found
                </div>
              ) : (
                filteredGroups.map((group) => (
                  <div key={group.label} className="mb-1.5 last:mb-0">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      {group.label}
                    </div>
                    {group.openings.map((entry) => {
                      const isTarget =
                        targetOpening?.eco === entry.eco &&
                        targetOpening?.name === entry.name;
                      return (
                        <button
                          key={`${entry.eco}-${entry.name}`}
                          type="button"
                          onClick={() => handlePickOpening(entry)}
                          className={`w-full flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                            isTarget
                              ? "bg-emerald-500/20 text-emerald-100"
                              : "text-slate-200 hover:bg-white/[0.06]"
                          }`}
                        >
                          <span className="truncate">{entry.name}</span>
                          <span className="font-mono text-[10px] text-slate-400 shrink-0">
                            {entry.eco}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* Clickable Common Reply Chips */}
      {nextBookMoves.length > 0 && (
        <div className="mt-3 pt-3 border-t border-white/[0.06]">
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-[11px] font-medium text-slate-400">
              {inBook ? "Common replies (click to practice)" : "Mainline book alternatives"}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {nextBookMoves.map((reply) => {
              const isActive = activeReply?.move === reply.move;
              const matchesTarget =
                targetOpening !== null &&
                (targetOpening.name === reply.name ||
                  targetOpening.moves[targetOpening.moves.length - 1] === reply.move);
              return (
                <button
                  key={reply.move}
                  type="button"
                  onClick={() => handleChipClick(reply)}
                  title={`Click to set ${reply.name} as Target Opening`}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors cursor-pointer ${
                    matchesTarget
                      ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-100"
                      : isActive
                        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                        : "border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]"
                  }`}
                >
                  <span className="font-mono font-semibold">{reply.move}</span>
                  <span className="text-[11px] opacity-80 truncate max-w-[115px]">
                    {reply.name}
                  </span>
                </button>
              );
            })}
          </div>

          {activeReply && (
            <p className="mt-2 rounded-lg bg-[#0f131b] px-2.5 py-2 text-xs leading-relaxed text-slate-300 border border-white/[0.05]">
              <span className="font-semibold text-slate-200">{activeReply.name}:</span>{" "}
              {activeReply.plan}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
