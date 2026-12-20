# AI Chess Coach

A Socratic chess trainer built with Next.js (App Router), TypeScript, Tailwind CSS, a client-side Stockfish 17.1 Web Worker, `chess.js`, `react-chessboard`, and optional Gemini / OpenAI coaching.

**Live Demo:** [https://ai-chess-coach-alpha.vercel.app/](https://ai-chess-coach-alpha.vercel.app/) — Play against a human-like Stockfish opponent with live opening detection and anti-spoiler coaching hints.

## Demo

![AI Chess Coach gameplay and Socratic hint ladder](assets/demo_board.png)

![Target Opening guided training mode](assets/demo_target_opening.png)

## Features

- Client-side Stockfish 17.1 lite single-threaded WASM engine running in a Web Worker (no cross-origin isolation headers needed).
- Easy, Medium, and Hard difficulty presets with weighted MultiPV selection and beginner-friendly randomization on Easy.
- 55-opening deterministic database (`data/openings.json`) with ECO codes, normalized-FEN transposition matching, and Target Opening guided mode.
- Anti-spoiler 3-level Socratic hint ladder (Subtle Nudge, Spotlight, Reveal Idea) with a rule-based fallback when no API key is set.
- Live eval bar, post-move accuracy badges, `Start Over` vs `New Game` controls, `Undo`, `Flip Board`, and side selection.

## Architecture Overview

```text
Browser UI (React + react-chessboard + chess.js)
├── Opening Book (data/openings.json + lib/openingLookup.ts)
│   └── Prefix / FEN transposition matching, Target Opening lines, reply chips
├── Stockfish 17.1 WASM Worker (lib/stockfishWorker.ts)
│   └── Opponent moves, live eval bar, blunder safety net, Level 3 MultiPV
└── POST /api/coach (app/api/coach/route.ts)
    ├── Opening-principle checks & post-move comparison (lib/coachLogic.ts)
    ├── Optional Gemini / OpenAI provider (lib/llmClient.ts)
    ├── Deterministic fallback when no API key is set or on error
    └── Anti-spoiler scrubber for Levels 1 and 2
```

## Project Structure

```text
ai-chess-coach/
├── .env.example                          # Optional LLM provider env template
├── .gitignore                            # Ignore rules for node_modules, .next, .env
├── README.md                             # Project documentation
├── assets/
│   ├── demo_board.png                    # Gameplay and hint ladder screenshot
│   └── demo_target_opening.png           # Target Opening mode screenshot
├── app/
│   ├── api/coach/route.ts                # Coaching API route with fallback guard
│   ├── globals.css                       # Tailwind styles and dark theme tokens
│   ├── layout.tsx                        # Root layout and metadata
│   └── page.tsx                          # Entry page rendering ChessCoachApp
├── components/
│   ├── ChessBoardPanel.tsx               # Board, legal indicators, and controls
│   ├── ChessCoachApp.tsx                 # Game state, engine, and coach orchestrator
│   ├── CoachPanel.tsx                    # 3-level hint ladder and accuracy badge
│   ├── EvalBar.tsx                       # Vertical animated evaluation bar
│   ├── MoveHistory.tsx                   # Scrollable algebraic move list
│   └── OpeningCard.tsx                   # Opening info, reply chips, target picker
├── data/
│   └── openings.json                     # 55 chess.js-verified openings
├── lib/
│   ├── coachLogic.ts                     # Prompts, principles, anti-spoiler, fallback
│   ├── llmClient.ts                      # Swappable Gemini / OpenAI client
│   ├── openingLookup.ts                  # Prefix, transposition, and target helpers
│   ├── stockfishWorker.ts                # Serialized Stockfish worker & move selection
│   └── types.ts                          # Shared TypeScript types and difficulty config
├── public/stockfish/
│   ├── stockfish-17.1-lite-single-03e3232.js   # Stockfish worker loader
│   └── stockfish-17.1-lite-single-03e3232.wasm # Single-threaded WASM binary
├── tests/
│   ├── coachLogic.test.ts                # Eval, anti-spoiler, principles, route tests
│   ├── moveSelection.test.ts             # Difficulty config and beginner selection tests
│   └── openingLookup.test.ts             # Book integrity, matching, and target tests
├── eslint.config.mjs                     # ESLint flat config
├── next.config.ts                        # Next.js config and WASM MIME headers
├── package.json                          # Dependencies and scripts
├── postcss.config.mjs                    # PostCSS config for Tailwind
├── tsconfig.json                         # TypeScript config
└── vitest.config.ts                      # Vitest test runner config
```

## Setup Instructions

1. Install dependencies:

   ```bash
   npm install
   ```

2. Optionally configure an LLM key for AI-generated phrasing (fallback coaching works with no key):

   ```bash
   cp .env.example .env.local
   # Add GEMINI_API_KEY or OPENAI_API_KEY to .env.local
   ```

3. Start the local dev server and open `http://localhost:3000`:

   ```bash
   npm run dev
   ```

4. Run tests, typecheck, lint, and production build:

   ```bash
   npm test
   npm run typecheck
   npm run lint
   npm run build
   ```

## Evaluation & Verification

| Check | Command | Status |
| :--- | :--- | :--- |
| Unit Tests (Vitest) | `npm test` | **46/46 passing** |
| Type Check | `npm run typecheck` | **0 errors** |
| Lint | `npm run lint` | **0 errors, 0 warnings** |
| Production Build | `npm run build` | **Succeeded** |
