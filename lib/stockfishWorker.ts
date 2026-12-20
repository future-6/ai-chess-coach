"use client";

import { Chess } from "chess.js";
import type {
  Difficulty,
  DifficultyConfig,
  EngineCandidate,
  EngineScore,
  OpeningMatch,
  OpponentReply,
  PositionAnalysis,
  Side,
} from "./types";
import { DIFFICULTY_CONFIG } from "./types";

const STOCKFISH_SCRIPT_PATH = "/stockfish/stockfish-17.1-lite-single-03e3232.js";

function parseSideToMove(fen: string): Side {
  const parts = fen.trim().split(/\s+/);
  return parts[1] === "b" ? "b" : "w";
}

function normalizeScoreToWhite(score: EngineScore, sideToMove: Side): EngineScore {
  const factor = sideToMove === "w" ? 1 : -1;
  return {
    cp: score.cp !== null ? score.cp * factor : null,
    mate: score.mate !== null ? score.mate * factor : null,
  };
}

interface ParsedInfoLine {
  depth: number;
  multipv: number;
  score: EngineScore;
  pv: string[];
}

function parseInfoLine(line: string, sideToMove: Side): ParsedInfoLine | null {
  if (!line.startsWith("info ")) return null;
  if (!line.includes(" score ")) return null;

  const depthMatch = line.match(/\bdepth (\d+)\b/);
  const multipvMatch = line.match(/\bmultipv (\d+)\b/);
  const cpMatch = line.match(/\bscore cp (-?\d+)\b/);
  const mateMatch = line.match(/\bscore mate (-?\d+)\b/);
  const pvMatch = line.match(/\bpv (.+)$/);

  if (!cpMatch && !mateMatch) return null;

  const rawScore: EngineScore = {
    cp: cpMatch ? parseInt(cpMatch[1], 10) : null,
    mate: mateMatch ? parseInt(mateMatch[1], 10) : null,
  };

  return {
    depth: depthMatch ? parseInt(depthMatch[1], 10) : 0,
    multipv: multipvMatch ? parseInt(multipvMatch[1], 10) : 1,
    score: normalizeScoreToWhite(rawScore, sideToMove),
    pv: pvMatch ? pvMatch[1].trim().split(/\s+/).filter(Boolean) : [],
  };
}

/**
 * Pick an integer search depth uniformly between `config.depthMin` and `config.depthMax`.
 */
export function pickSearchDepth(
  config: Pick<DifficultyConfig, "depthMin" | "depthMax">,
  rng: () => number = Math.random
): number {
  const min = Math.min(config.depthMin, config.depthMax);
  const max = Math.max(config.depthMin, config.depthMax);
  if (min === max) return min;
  return min + Math.floor(rng() * (max - min + 1));
}

/**
 * Choose a move from MultiPV candidates using weighted probabilities so lower
 * difficulties play natural moves mixed with human-like inaccuracies/blunders.
 */
export function selectWeightedCandidate(
  candidates: EngineCandidate[],
  weights: number[],
  rng: () => number = Math.random
): EngineCandidate | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const pool = candidates.slice(0, Math.max(1, weights.length));
  const poolWeights = pool.map((_, idx) => Math.max(0, weights[idx] ?? 0));
  const totalWeight = poolWeights.reduce((sum, w) => sum + w, 0);

  if (totalWeight <= 0) {
    return pool[0];
  }

  let threshold = rng() * totalWeight;
  for (let i = 0; i < pool.length; i++) {
    threshold -= poolWeights[i];
    if (threshold <= 0) {
      return pool[i];
    }
  }
  return pool[pool.length - 1];
}

/**
 * While the game is in book, pick a legal documented reply from `data/openings.json`
 * so the player gets realistic opening practice instead of instant engine theory.
 */
export function pickOpeningBookReply(
  openingMatch: OpeningMatch,
  fen: string,
  rng: () => number = Math.random
): { uci: string; san: string; reply: OpponentReply } | null {
  if (!openingMatch.inBook || openingMatch.nextBookMoves.length === 0) {
    return null;
  }

  const legalReplies: Array<{ uci: string; san: string; reply: OpponentReply }> = [];
  for (const reply of openingMatch.nextBookMoves) {
    try {
      const chess = new Chess(fen);
      const mv = chess.move(reply.move);
      if (mv) {
        legalReplies.push({
          uci: `${mv.from}${mv.to}${mv.promotion ?? ""}`,
          san: mv.san,
          reply,
        });
      }
    } catch {
      // Skip invalid book candidate for this FEN
    }
  }

  if (legalReplies.length === 0) return null;
  const idx = Math.floor(rng() * legalReplies.length);
  return legalReplies[Math.min(idx, legalReplies.length - 1)];
}

/**
 * Filter legal moves to avoid allowing an immediate mate-in-1 when safer moves exist.
 */
function pickRandomLegalMoveAvoidingMateInOne(
  fen: string,
  rng: () => number
): string | null {
  try {
    const chess = new Chess(fen);
    const legalMoves = chess.moves({ verbose: true });
    if (legalMoves.length === 0) return null;
    if (legalMoves.length === 1) {
      return `${legalMoves[0].from}${legalMoves[0].to}${legalMoves[0].promotion ?? ""}`;
    }

    const safeMoves = legalMoves.filter((mv) => {
      const next = new Chess(fen);
      next.move(mv);
      // Check if opponent can deliver immediate checkmate on the very next ply
      if (next.isCheckmate()) return false;
      const replies = next.moves({ verbose: true });
      return !replies.some((r) => {
        const afterReply = new Chess(next.fen());
        afterReply.move(r);
        return afterReply.isCheckmate();
      });
    });

    const pool = safeMoves.length > 0 ? safeMoves : legalMoves;
    const chosen = pool[Math.min(Math.floor(rng() * pool.length), pool.length - 1)];
    return `${chosen.from}${chosen.to}${chosen.promotion ?? ""}`;
  } catch {
    return null;
  }
}

/**
 * Beginner-friendly move selector for Easy mode:
 *  - `randomMoveChance` (~35%): picks either a bottom-half MultiPV line or a random legal move
 *    (avoiding hanging immediate mate-in-1 unless forced).
 *  - Otherwise (~65%): picks across the flatter MultiPV weights so mistakes feel natural.
 */
export function selectBeginnerMove(
  fen: string,
  candidates: EngineCandidate[],
  config: Pick<DifficultyConfig, "moveWeights" | "randomMoveChance">,
  rng: () => number = Math.random
): { uci: string | null; score: EngineScore; wasRandomBlunderPick: boolean } {
  if (config.randomMoveChance > 0 && rng() < config.randomMoveChance) {
    // Alternate between a random legal move and the bottom half of MultiPV candidates
    const pickBottomHalf = candidates.length >= 2 && rng() < 0.5;
    if (pickBottomHalf) {
      const halfStart = Math.floor(candidates.length / 2);
      const bottomPool = candidates.slice(halfStart);
      const idx = Math.min(Math.floor(rng() * bottomPool.length), bottomPool.length - 1);
      const chosen = bottomPool[idx];
      return {
        uci: chosen.uci,
        score: chosen.score,
        wasRandomBlunderPick: true,
      };
    }

    const randomUci = pickRandomLegalMoveAvoidingMateInOne(fen, rng);
    if (randomUci) {
      const matchingCand = candidates.find((c) => c.uci === randomUci);
      return {
        uci: randomUci,
        score: matchingCand?.score ?? candidates[0]?.score ?? { cp: 0, mate: null },
        wasRandomBlunderPick: true,
      };
    }
  }

  const weighted = selectWeightedCandidate(candidates, config.moveWeights, rng);
  return {
    uci: weighted?.uci ?? candidates[0]?.uci ?? null,
    score: weighted?.score ?? candidates[0]?.score ?? { cp: 0, mate: null },
    wasRandomBlunderPick: false,
  };
}

/**
 * Dedicated client-side wrapper around a Stockfish WASM Web Worker.
 * Serializes engine commands so concurrent UI triggers never interleave UCI output.
 */
export class StockfishClient {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private destroyed = false;
  private queue: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(line: string) => void>();
  private currentSkillLevel: number | null = null;
  private currentMultiPV: number | null = null;
  private currentLimitStrength: boolean | null = null;
  private supportsLimitStrength = false;

  init(): Promise<void> {
    if (typeof window === "undefined") {
      return Promise.resolve();
    }
    if (this.destroyed) {
      return Promise.reject(new Error("StockfishClient has been terminated"));
    }
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise<void>((resolve, reject) => {
      try {
        const worker = new Worker(STOCKFISH_SCRIPT_PATH);
        this.worker = worker;

        let uciOk = false;
        const timeoutId = window.setTimeout(() => {
          if (!uciOk) {
            reject(new Error("Stockfish worker timed out while initializing"));
          }
        }, 15000);

        worker.onmessage = (event: MessageEvent<string>) => {
          const text = typeof event.data === "string" ? event.data : "";
          if (!text) return;
          const lines = text.split(/\r?\n/);
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) continue;

            if (line.includes("option name UCI_LimitStrength")) {
              this.supportsLimitStrength = true;
            }
            if (!uciOk && line === "uciok") {
              uciOk = true;
              worker.postMessage("isready");
              continue;
            }
            if (uciOk && line === "readyok") {
              window.clearTimeout(timeoutId);
              resolve();
            }

            for (const listener of this.listeners) {
              listener(line);
            }
          }
        };

        worker.onerror = (err) => {
          window.clearTimeout(timeoutId);
          reject(new Error(err.message || "Stockfish worker failed to load"));
        };

        worker.postMessage("uci");
      } catch (err) {
        reject(err instanceof Error ? err : new Error("Failed to spawn Stockfish worker"));
      }
    });

    return this.readyPromise;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private send(command: string) {
    this.worker?.postMessage(command);
  }

  private waitForReady(): Promise<void> {
    return new Promise((resolve) => {
      const handler = (line: string) => {
        if (line === "readyok") {
          this.listeners.delete(handler);
          resolve();
        }
      };
      this.listeners.add(handler);
      this.send("isready");
    });
  }

  private applyStrengthOptions(
    skillLevel: number,
    useLimitStrength: boolean,
    uciElo?: number
  ) {
    if (this.supportsLimitStrength && this.currentLimitStrength !== useLimitStrength) {
      this.send(
        `setoption name UCI_LimitStrength value ${useLimitStrength ? "true" : "false"}`
      );
      this.currentLimitStrength = useLimitStrength;
    }

    if (useLimitStrength && this.supportsLimitStrength && typeof uciElo === "number") {
      this.send(`setoption name UCI_Elo value ${uciElo}`);
    } else if (this.currentSkillLevel !== skillLevel) {
      this.send(`setoption name Skill Level value ${skillLevel}`);
      this.currentSkillLevel = skillLevel;
    }
  }

  /**
   * Evaluate a position silently for the eval bar, blunder safety net, or Level 3 hints.
   */
  analyzePosition(
    fen: string,
    depth = 10,
    multiPv = 3,
    moveTimeMs = 1200
  ): Promise<PositionAnalysis> {
    return this.enqueue(async () => {
      await this.init();
      if (this.destroyed || !this.worker) {
        throw new Error("Stockfish worker unavailable");
      }

      const sideToMove = parseSideToMove(fen);
      const pvMap = new Map<number, { depth: number; score: EngineScore; pv: string[] }>();
      let highestDepth = 0;

      this.applyStrengthOptions(20, false);
      if (this.currentMultiPV !== multiPv) {
        this.send(`setoption name MultiPV value ${multiPv}`);
        this.currentMultiPV = multiPv;
      }

      await this.waitForReady();

      const bestMoveUci = await new Promise<string | null>((resolve) => {
        const timer = window.setTimeout(() => {
          this.send("stop");
        }, moveTimeMs + 500);

        const handler = (line: string) => {
          if (line.startsWith("info ")) {
            const parsed = parseInfoLine(line, sideToMove);
            if (parsed && parsed.pv.length > 0) {
              const prev = pvMap.get(parsed.multipv);
              if (!prev || parsed.depth >= prev.depth) {
                pvMap.set(parsed.multipv, {
                  depth: parsed.depth,
                  score: parsed.score,
                  pv: parsed.pv,
                });
                if (parsed.depth > highestDepth) highestDepth = parsed.depth;
              }
            }
          } else if (line.startsWith("bestmove ")) {
            window.clearTimeout(timer);
            this.listeners.delete(handler);
            const match = line.match(/^bestmove (\S+)/);
            const mv = match?.[1];
            resolve(mv && mv !== "(none)" ? mv : null);
          }
        };

        this.listeners.add(handler);
        this.send(`position fen ${fen}`);
        this.send(`go depth ${depth} movetime ${moveTimeMs}`);
      });

      const candidates: EngineCandidate[] = Array.from(pvMap.entries())
        .sort(([a], [b]) => a - b)
        .map(([mpv, data]) => ({
          uci: data.pv[0],
          score: data.score,
          pv: data.pv,
          multipv: mpv,
        }));

      const primaryScore: EngineScore = candidates[0]?.score ?? { cp: 0, mate: null };

      return {
        fen,
        depth: highestDepth,
        score: primaryScore,
        bestMoveUci: bestMoveUci ?? candidates[0]?.uci ?? null,
        candidates,
      };
    });
  }

  /**
   * Compute a human-like, beatable AI opponent move at the selected difficulty tier.
   * Uses MultiPV weighted selection on Easy (5 lines) and Medium (3 lines).
   */
  chooseOpponentMove(
    fen: string,
    difficulty: Difficulty
  ): Promise<{
    bestMoveUci: string | null;
    score: EngineScore;
    candidates: EngineCandidate[];
    depthUsed: number;
  }> {
    return this.enqueue(async () => {
      await this.init();
      if (this.destroyed || !this.worker) {
        throw new Error("Stockfish worker unavailable");
      }

      const config = DIFFICULTY_CONFIG[difficulty];
      const depth = pickSearchDepth(config);
      const sideToMove = parseSideToMove(fen);
      const pvMap = new Map<number, { depth: number; score: EngineScore; pv: string[] }>();
      let highestDepth = 0;

      if (this.currentMultiPV !== config.multiPv) {
        this.send(`setoption name MultiPV value ${config.multiPv}`);
        this.currentMultiPV = config.multiPv;
      }
      this.applyStrengthOptions(
        config.skillLevel,
        config.uciLimitStrength,
        config.uciElo
      );

      await this.waitForReady();

      const engineBestUci = await new Promise<string | null>((resolve) => {
        const timer = window.setTimeout(() => {
          this.send("stop");
        }, config.moveTimeMs + 800);

        const handler = (line: string) => {
          if (line.startsWith("info ")) {
            const parsed = parseInfoLine(line, sideToMove);
            if (parsed && parsed.pv.length > 0) {
              const prev = pvMap.get(parsed.multipv);
              if (!prev || parsed.depth >= prev.depth) {
                pvMap.set(parsed.multipv, {
                  depth: parsed.depth,
                  score: parsed.score,
                  pv: parsed.pv,
                });
                if (parsed.depth > highestDepth) highestDepth = parsed.depth;
              }
            }
          } else if (line.startsWith("bestmove ")) {
            window.clearTimeout(timer);
            this.listeners.delete(handler);
            const match = line.match(/^bestmove (\S+)/);
            const mv = match?.[1];
            resolve(mv && mv !== "(none)" ? mv : null);
          }
        };

        this.listeners.add(handler);
        this.send(`position fen ${fen}`);
        this.send(`go depth ${depth} movetime ${config.moveTimeMs}`);
      });

      const candidates: EngineCandidate[] = Array.from(pvMap.entries())
        .sort(([a], [b]) => a - b)
        .map(([mpv, data]) => ({
          uci: data.pv[0],
          score: data.score,
          pv: data.pv,
          multipv: mpv,
        }));

      const pickedResult =
        config.randomMoveChance > 0
          ? selectBeginnerMove(fen, candidates, config)
          : (() => {
              const weighted =
                config.multiPv > 1
                  ? selectWeightedCandidate(candidates, config.moveWeights)
                  : candidates[0] ?? null;
              return {
                uci: weighted?.uci ?? engineBestUci ?? null,
                score: weighted?.score ?? candidates[0]?.score ?? { cp: 0, mate: null },
              };
            })();

      return {
        bestMoveUci: pickedResult.uci ?? engineBestUci ?? null,
        score: pickedResult.score,
        candidates,
        depthUsed: highestDepth || depth,
      };
    });
  }

  newGame() {
    this.enqueue(async () => {
      if (this.destroyed || !this.worker) return;
      this.send("stop");
      this.send("ucinewgame");
      await this.waitForReady();
    });
  }

  terminate() {
    this.destroyed = true;
    this.listeners.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
