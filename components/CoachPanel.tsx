"use client";

import {
  Sparkles,
  Lightbulb,
  Crosshair,
  Eye,
  ShieldCheck,
  Loader2,
  Target,
} from "lucide-react";
import type {
  CoachResponse,
  HintLevel,
  MoveClassification,
} from "@/lib/types";

interface CoachPanelProps {
  activeHintLevel: HintLevel | null;
  coachResponse: CoachResponse | null;
  loading: boolean;
  error: string | null;
  lastClassification: MoveClassification | null;
  lastCentipawnLoss: number | null;
  lastPlayerMoveSan: string | null;
  analyzingMove: boolean;
  disabled: boolean;
  onRequestHint: (level: HintLevel) => void;
}

const CLASSIFICATION_STYLES: Record<
  MoveClassification,
  { badge: string; dot: string }
> = {
  Best: {
    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    dot: "bg-emerald-400",
  },
  Good: {
    badge: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    dot: "bg-sky-400",
  },
  Inaccuracy: {
    badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    dot: "bg-amber-400",
  },
  Mistake: {
    badge: "bg-orange-500/15 text-orange-300 border-orange-500/30",
    dot: "bg-orange-400",
  },
  Blunder: {
    badge: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    dot: "bg-rose-500",
  },
};

const HINT_BUTTONS: Array<{
  level: HintLevel;
  label: string;
  desc: string;
  icon: typeof Lightbulb;
}> = [
  {
    level: 1,
    label: "1. Subtle Nudge",
    desc: "Opening purpose & principles",
    icon: Lightbulb,
  },
  {
    level: 2,
    label: "2. Spotlight",
    desc: "Plan, trap & principle habits",
    icon: Crosshair,
  },
  {
    level: 3,
    label: "3. Reveal Idea",
    desc: "Best engine move & idea",
    icon: Eye,
  },
];

export function CoachPanel({
  activeHintLevel,
  coachResponse,
  loading,
  error,
  lastClassification,
  lastCentipawnLoss,
  lastPlayerMoveSan,
  analyzingMove,
  disabled,
  onRequestHint,
}: CoachPanelProps) {
  const providerLabel =
    coachResponse?.provider === "gemini"
      ? "Gemini Coach"
      : coachResponse?.provider === "openai"
        ? "OpenAI Coach"
        : coachResponse?.provider === "fallback"
          ? "Rule-based Coach"
          : null;

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#151922] p-4 shadow-sm flex flex-col gap-3">
      {/* Header + Last Move Accuracy Badge */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-400">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-100 leading-tight">
              Socratic Coach
            </h2>
            <p className="text-[11px] text-slate-400 leading-tight">
              Anti-spoiler hint ladder
            </p>
          </div>
        </div>

        {analyzingMove ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-slate-400">
            <Loader2 className="h-3 w-3 animate-spin" />
            Checking…
          </span>
        ) : lastClassification ? (
          <div className="flex items-center gap-1.5">
            {lastPlayerMoveSan && (
              <span className="font-mono text-[11px] text-slate-400">
                {lastPlayerMoveSan}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${CLASSIFICATION_STYLES[lastClassification].badge}`}
              title={
                lastCentipawnLoss !== null
                  ? `Estimated ${lastCentipawnLoss} centipawns lost`
                  : undefined
              }
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${CLASSIFICATION_STYLES[lastClassification].dot}`}
              />
              {lastClassification}
              {lastCentipawnLoss !== null && lastCentipawnLoss > 0 && (
                <span className="font-mono font-normal opacity-80">
                  −{lastCentipawnLoss}
                </span>
              )}
            </span>
          </div>
        ) : null}
      </div>

      {/* 3-Level Hint Ladder */}
      <div className="grid grid-cols-1 gap-1.5">
        {HINT_BUTTONS.map(({ level, label, desc, icon: Icon }) => {
          const isActive = activeHintLevel === level;
          const buttonStyle =
            level === 1
              ? isActive
                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-100"
                : "border-white/[0.07] bg-white/[0.025] text-slate-200 hover:bg-white/[0.06]"
              : level === 2
                ? isActive
                  ? "border-amber-500/50 bg-amber-500/15 text-amber-100"
                  : "border-white/[0.07] bg-white/[0.025] text-slate-200 hover:bg-white/[0.06]"
                : isActive
                  ? "border-rose-500/50 bg-rose-500/15 text-rose-100"
                  : "border-white/[0.07] bg-white/[0.025] text-slate-200 hover:bg-white/[0.06]";

          return (
            <button
              key={level}
              type="button"
              disabled={disabled || loading}
              onClick={() => onRequestHint(level)}
              className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${buttonStyle}`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Icon className="h-3.5 w-3.5 shrink-0 opacity-85" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold leading-tight">{label}</div>
                  <div className="text-[10px] opacity-65 leading-tight mt-0.5">
                    {desc}
                  </div>
                </div>
              </div>
              {loading && isActive && (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin opacity-80" />
              )}
            </button>
          );
        })}
      </div>

      {/* Feedback Area */}
      <div className="rounded-lg border border-white/[0.06] bg-[#0f131b] p-3 min-h-[104px] flex flex-col justify-between">
        {loading ? (
          <div className="flex items-center gap-2 text-xs text-slate-400 my-auto">
            <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
            <span>Coach is reading the position…</span>
          </div>
        ) : error ? (
          <p className="text-xs text-rose-300 leading-relaxed">{error}</p>
        ) : coachResponse ? (
          <>
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-300 shrink-0">
                    {coachResponse.title}
                  </span>
                  {coachResponse.targetOpeningName && (
                    <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200 truncate">
                      <Target className="h-2.5 w-2.5 shrink-0 text-emerald-400" />
                      <span className="truncate">{coachResponse.targetOpeningName}</span>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {coachResponse.spoilerFiltered && (
                    <span
                      className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300"
                      title="Anti-spoiler guard caught and removed an exact move leak"
                    >
                      <ShieldCheck className="h-2.5 w-2.5" />
                      Spoiler guarded
                    </span>
                  )}
                  {providerLabel && (
                    <span className="text-[10px] text-slate-500">
                      {providerLabel}
                    </span>
                  )}
                </div>
              </div>
              {coachResponse.postMoveSummary && (
                <div className="mb-2.5 rounded-md border border-white/[0.06] bg-white/[0.025] px-2.5 py-2 text-[11px] leading-relaxed text-slate-300">
                  <span className="font-semibold text-slate-200">
                    vs. opening plan:{" "}
                  </span>
                  {coachResponse.postMoveSummary}
                </div>
              )}
              <p className="text-[13px] leading-relaxed text-slate-200">
                {coachResponse.message}
              </p>
              {coachResponse.principles && coachResponse.principles.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1">
                  {coachResponse.principles.map((p) => (
                    <span
                      key={p}
                      className="rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-200"
                    >
                      {p}
                    </span>
                  ))}
                </div>
              )}
            </div>
            {coachResponse.suggestedFollowUp && (
              <p className="mt-2 pt-2 border-t border-white/[0.05] text-[11px] text-slate-400">
                {coachResponse.suggestedFollowUp}
              </p>
            )}
          </>
        ) : (
          <div className="my-auto text-xs leading-relaxed text-slate-400">
            Click <strong className="text-slate-200">1. Subtle Nudge</strong>{" "}
            anytime for a conceptual hint without spoilers—step up the ladder
            only if you want a stronger clue.
          </div>
        )}
      </div>
    </section>
  );
}
