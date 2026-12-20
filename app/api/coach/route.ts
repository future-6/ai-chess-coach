import { NextResponse } from "next/server";
import {
  analyzeOpeningPrinciples,
  buildPostMoveExplanation,
  buildSystemPrompt,
  buildUserPrompt,
  classifyMove,
  computeCentipawnLoss,
  enforceAntiSpoiler,
  generateFallbackCoachResponse,
  getTargetOpeningGuidance,
  shouldIncludeEngineCandidates,
} from "@/lib/coachLogic";
import { generateCoachText } from "@/lib/llmClient";
import type { CoachRequest, CoachResponse, HintLevel } from "@/lib/types";

export const runtime = "nodejs";

function isValidHintLevel(val: unknown): val is HintLevel {
  return val === 1 || val === 2 || val === 3;
}

export async function POST(request: Request) {
  let body: Partial<CoachRequest>;
  try {
    body = (await request.json()) as Partial<CoachRequest>;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload" },
      { status: 400 }
    );
  }

  if (!body.fen || typeof body.fen !== "string") {
    return NextResponse.json(
      { error: "Missing required field: fen" },
      { status: 400 }
    );
  }

  if (!isValidHintLevel(body.hintLevel)) {
    return NextResponse.json(
      { error: "hintLevel must be 1, 2, or 3" },
      { status: 400 }
    );
  }

  const playerColor = body.playerColor === "b" ? "b" : "w";
  const lastMoveSide =
    body.lastMoveSide === "b" || body.lastMoveSide === "w"
      ? body.lastMoveSide
      : null;

  const computedLoss =
    typeof body.centipawnLoss === "number"
      ? Math.max(0, Math.round(body.centipawnLoss))
      : lastMoveSide
        ? computeCentipawnLoss(
            body.evalBefore ?? null,
            body.evalAfter ?? null,
            lastMoveSide
          )
        : null;

  const classification = body.classification ?? classifyMove(computedLoss);

  const normalizedRequest: CoachRequest = {
    fen: body.fen,
    pgn: typeof body.pgn === "string" ? body.pgn : "",
    moves: Array.isArray(body.moves) ? body.moves.map(String) : [],
    playerColor,
    lastMoveSan: typeof body.lastMoveSan === "string" ? body.lastMoveSan : null,
    lastMoveSide,
    lastMoveInBook: Boolean(body.lastMoveInBook),
    lastMoveFenBefore:
      typeof body.lastMoveFenBefore === "string" ? body.lastMoveFenBefore : null,
    opening: body.opening ?? null,
    targetOpening: body.targetOpening ?? null,
    targetOpeningNotice:
      typeof body.targetOpeningNotice === "string" ? body.targetOpeningNotice : null,
    inBook: Boolean(body.inBook),
    leftTheory: Boolean(body.leftTheory),
    evalBefore: body.evalBefore ?? null,
    evalAfter: body.evalAfter ?? null,
    centipawnLoss: computedLoss,
    classification,
    topCandidates: Array.isArray(body.topCandidates)
      ? body.topCandidates.slice(0, 3)
      : [],
    hintLevel: body.hintLevel,
    focusMode: body.focusMode === "last-move" ? "last-move" : "next-move",
  };

  let fallbackResponse: CoachResponse;
  try {
    // Compute deterministic opening-principle findings & post-move explanation
    const principles = analyzeOpeningPrinciples(
      normalizedRequest.moves,
      normalizedRequest.playerColor,
      normalizedRequest.fen
    );
    const postMoveSummary = buildPostMoveExplanation(normalizedRequest, principles);
    const includeEngineCandidates = shouldIncludeEngineCandidates(normalizedRequest);
    const hasCompatibleTarget = Boolean(getTargetOpeningGuidance(normalizedRequest));

    // Strip engine candidates from LLM prompt request unless Level 3 or severe blunder recovery
    const llmRequest: CoachRequest = includeEngineCandidates
      ? normalizedRequest
      : { ...normalizedRequest, topCandidates: [] };

    // Build deterministic fallback first — also acts as the anti-spoiler safety net
    fallbackResponse = generateFallbackCoachResponse(normalizedRequest);

    const llmResult = await generateCoachText({
      systemPrompt: buildSystemPrompt(
        normalizedRequest.hintLevel,
        includeEngineCandidates,
        hasCompatibleTarget
      ),
      userPrompt: buildUserPrompt(llmRequest),
      temperature: normalizedRequest.hintLevel === 3 ? 0.35 : 0.45,
      maxTokens: 220,
    });

    if (!llmResult) {
      return NextResponse.json<CoachResponse>(fallbackResponse);
    }

    // Strictly enforce anti-spoiler rules on LLM output for Levels 1 & 2
    // (keeps full hidden topCandidates as the blocklist even when omitted from the prompt)
    const sanitized = enforceAntiSpoiler(
      llmResult.text,
      normalizedRequest.hintLevel,
      normalizedRequest.topCandidates,
      fallbackResponse.message
    );

    const response: CoachResponse = {
      hintLevel: normalizedRequest.hintLevel,
      title: fallbackResponse.title,
      message: sanitized.message,
      postMoveSummary,
      principles: principles.map((p) => p.label),
      targetOpeningName: normalizedRequest.targetOpening?.name ?? null,
      provider: llmResult.provider,
      spoilerFiltered: sanitized.spoilerFiltered,
      classification,
      suggestedFollowUp: fallbackResponse.suggestedFollowUp,
    };

    return NextResponse.json<CoachResponse>(response);
  } catch (err) {
    console.error("[/api/coach] Unexpected error, falling back to deterministic coach:", err);
    try {
      const safeFallback = generateFallbackCoachResponse(normalizedRequest);
      return NextResponse.json<CoachResponse>(safeFallback);
    } catch (fallbackErr) {
      console.error("[/api/coach] Fallback generator also failed:", fallbackErr);
      return NextResponse.json<CoachResponse>({
        hintLevel: normalizedRequest.hintLevel,
        title:
          normalizedRequest.hintLevel === 1
            ? "Subtle Nudge"
            : normalizedRequest.hintLevel === 2
              ? "Spotlight"
              : "Reveal Idea",
        message:
          "Focus on core opening priorities right now: fight for the center, activate your minor pieces, and keep your king safe.",
        postMoveSummary: null,
        principles: [],
        targetOpeningName: null,
        provider: "fallback",
        spoilerFiltered: false,
        classification,
        suggestedFollowUp: "Try continuing with harmonious piece development.",
      });
    }
  }
}
