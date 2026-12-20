export type Side = "w" | "b";

export type Difficulty = "easy" | "medium" | "hard";

export interface DifficultyConfig {
  label: string;
  /** Minimum search depth (inclusive) */
  depthMin: number;
  /** Maximum search depth (inclusive) */
  depthMax: number;
  description: string;
  skillLevel: number;
  /** Number of candidate lines to request from Stockfish for human-like variety */
  multiPv: number;
  /** Relative selection weights for candidates 1..multiPv */
  moveWeights: number[];
  /** Probability (0..1) of picking a random legal or bottom-half MultiPV move (beginner mistakes) */
  randomMoveChance: number;
  /** Whether to enable UCI_LimitStrength / UCI_Elo (only when explicitly desired) */
  uciLimitStrength: boolean;
  uciElo?: number;
  moveTimeMs: number;
}

export const DIFFICULTY_CONFIG: Record<Difficulty, DifficultyConfig> = {
  easy: {
    label: "Easy",
    depthMin: 1,
    depthMax: 1,
    description: "Beginner · Makes mistakes",
    skillLevel: 0,
    multiPv: 8,
    // Flat weights across top 8 candidates so Easy rarely hammers the #1 engine line
    moveWeights: [0.22, 0.17, 0.14, 0.12, 0.11, 0.09, 0.08, 0.07],
    randomMoveChance: 0.35,
    uciLimitStrength: false,
    moveTimeMs: 200,
  },
  medium: {
    label: "Medium",
    depthMin: 4,
    depthMax: 5,
    description: "Skill 5 · Depth 4–5 · Winnable club play",
    skillLevel: 5,
    multiPv: 3,
    // Mostly best move, occasionally plays the 2nd-best (or rarely 3rd-best) option
    moveWeights: [0.68, 0.24, 0.08],
    randomMoveChance: 0,
    uciLimitStrength: false,
    moveTimeMs: 450,
  },
  hard: {
    label: "Hard",
    depthMin: 9,
    depthMax: 10,
    description: "Skill 12 · Depth 9–10 · Strong club test",
    skillLevel: 12,
    multiPv: 1,
    moveWeights: [1],
    randomMoveChance: 0,
    uciLimitStrength: false,
    moveTimeMs: 900,
  },
};

export interface EngineScore {
  /** Evaluation in centipawns from White's perspective. Null when mate is forced. */
  cp: number | null;
  /** Mate in N moves from White's perspective (positive = White mates, negative = Black mates). */
  mate: number | null;
}

export interface EngineCandidate {
  uci: string;
  san?: string;
  score: EngineScore;
  pv: string[];
  multipv: number;
}

export interface PositionAnalysis {
  fen: string;
  depth: number;
  score: EngineScore;
  bestMoveUci: string | null;
  candidates: EngineCandidate[];
}

export interface OpponentReply {
  move: string;
  name: string;
  plan: string;
}

export interface OpeningEntry {
  eco: string;
  name: string;
  moves: string[];
  pgn: string;
  fen: string;
  idea: string;
  replies: OpponentReply[];
}

export interface OpeningMatch {
  opening: OpeningEntry | null;
  inBook: boolean;
  /** Number of plies matched in the current opening line */
  matchedPlies: number;
  /** True if this game previously matched an opening and has now diverged */
  leftTheory: boolean;
  /** The half-move index (1-based) where the game left the opening book */
  leftTheoryAtPly: number | null;
  /** The SAN move that diverged from the book */
  divergedMove: string | null;
  /** Exact FEN transposition match flag */
  viaTransposition: boolean;
  /** Expected next book moves from the matched opening(s) */
  nextBookMoves: OpponentReply[];
}

export type MoveClassification =
  | "Best"
  | "Good"
  | "Inaccuracy"
  | "Mistake"
  | "Blunder";

export type HintLevel = 1 | 2 | 3;

export interface PrincipleFinding {
  id:
    | "moved-piece-twice"
    | "delayed-castling"
    | "early-queen"
    | "blocked-bishop"
    | "neglected-center"
    | "undeveloped-minors";
  severity: "info" | "warning";
  zone: string;
  label: string;
  nudge: string;
  spotlight: string;
}

export interface CoachRequest {
  fen: string;
  pgn: string;
  moves: string[];
  playerColor: Side;
  lastMoveSan: string | null;
  lastMoveSide: Side | null;
  /** True when the player's last move stayed in the opening book */
  lastMoveInBook?: boolean;
  /** Optional FEN immediately before the player's last move */
  lastMoveFenBefore?: string | null;
  opening: OpeningEntry | null;
  /** Explicitly selected guided Target Opening, if active */
  targetOpening?: OpeningEntry | null;
  /** Status note when a move stayed in, cleared, or switched the target opening */
  targetOpeningNotice?: string | null;
  inBook: boolean;
  leftTheory: boolean;
  evalBefore: EngineScore | null;
  evalAfter: EngineScore | null;
  centipawnLoss: number | null;
  classification: MoveClassification | null;
  topCandidates: Array<{
    uci: string;
    san: string;
    score: EngineScore;
  }>;
  hintLevel: HintLevel;
  /** Side to move for the coaching prompt (usually the player's current turn, or evaluating the player's last move) */
  focusMode: "next-move" | "last-move";
}

export interface CoachResponse {
  hintLevel: HintLevel;
  title: string;
  message: string;
  /** Brief comparison of the player's last move vs. the opening's standard plan */
  postMoveSummary?: string | null;
  /** Active opening-principle findings surfaced by deterministic analysis */
  principles?: string[];
  /** Name of the active Target Opening being taught, if any */
  targetOpeningName?: string | null;
  provider: "gemini" | "openai" | "fallback";
  spoilerFiltered: boolean;
  classification: MoveClassification | null;
  suggestedFollowUp?: string;
}

export interface MoveRecord {
  ply: number;
  moveNumber: number;
  side: Side;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  evalBefore?: EngineScore | null;
  evalAfter?: EngineScore | null;
  centipawnLoss?: number | null;
  classification?: MoveClassification | null;
  bestMoveSan?: string | null;
}
