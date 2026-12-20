# AI Chess Coach

A Socratic chess trainer built with **Next.js (App Router)**, **TypeScript**, **Tailwind CSS**, a client-side **Stockfish 17.1 WASM** Web Worker, **`chess.js`**, **`react-chessboard`**, and optional **Gemini / OpenAI** coaching.

**Live Demo:** [https://your-vercel-app.vercel.app](https://your-vercel-app.vercel.app) <!-- Replace with your deployed Vercel URL -->

---

## Demo

![AI Chess Coach gameplay and Socratic hint ladder](assets/demo_board.png)

![Target Opening guided training mode](assets/demo_target_opening.png)

---

## Features

- **Client-Side Stockfish 17.1 Engine (`Web Worker`)**: Runs the single-threaded Stockfish 17.1 lite WASM build (`public/stockfish/`) off the main thread for non-blocking UI performance—zero `COOP`/`COEP` headers required for Vercel deployment.
- **Human-Like, Beatable Difficulty Presets**:
  - **Easy** (*Beginner · Makes mistakes*): `Skill Level 0`, `depth 1`, `MultiPV 8` with flat weights across the top 8 moves plus a **35%** chance to play a random legal move (avoiding immediate mate-in-1 when safer moves exist) or a bottom-half MultiPV option.
  - **Medium** (*Winnable club play*): `Skill Level 5`, `depth 4–5`, weighted `MultiPV 3` (occasionally plays the 2nd- or 3rd-best line).
  - **Hard** (*Strong club test*): `Skill Level 12`, `depth 9–10`, `MultiPV 1`.
- **Deterministic Opening Book & Guided Target Mode**: 55 `chess.js`-verified openings in `data/openings.json` with ECO codes, core plans, common replies, and normalized-FEN transposition detection. Lock any opening via reply chips or the searchable, grouped dropdown to activate **Target Opening** mode—the AI follows the target line while compatible, and the coach updates immediately without waiting for another move.
- **Opening-First, Anti-Spoiler 3-Level Hint Ladder**:
  - **1. Subtle Nudge**: Opening purpose and principle-based guidance (no move notation or target squares).
  - **2. Spotlight**: Board zone, piece role, common opponent plans/traps, and detected opening-principle habits (still no exact squares or algebraic moves).
  - **3. Reveal Idea**: Leads with the Target Opening move and plan when active (or Stockfish's strongest candidate otherwise), keeping engine alternatives as brief side notes unless a move is a tactical blunder.
  - Includes a deterministic rule-based fallback so the app works smoothly out of the box with no API key.
- **Post-Move Evaluation & Clean Controls**: Silent centipawn-loss/mate evaluation powers the vertical eval bar, post-move accuracy badges (`Best`, `Good`, `Inaccuracy`, `Mistake`, `Blunder`), and blunder safety net—paired with distinct **Start Over** (keeps active Target Opening) and **New Game** (clears Target Opening) controls, `Undo`, `Flip Board`, and White/Black side selection.

---

## Architecture Overview

```text
Browser UI (React + react-chessboard + chess.js)
   ├── Local Opening Book (data/openings.json + lib/openingLookup.ts)
   │      └── Prefix / FEN transposition matching, Target Opening lines, reply chips
   ├── Stockfish 17.1 WASM Web Worker (lib/stockfishWorker.ts)
   │      └── AI moves (difficulty presets), live eval bar, blunder safety net, Level 3 MultiPV
   └── POST /api/coach (app/api/coach/route.ts)
          ├── Opening-principle checks & post-move comparison (lib/coachLogic.ts)
          ├── Optional LLM call via Gemini / OpenAI (lib/llmClient.ts)
          ├── Deterministic rule-based fallback (when no API key is configured or on error)
          └── Strict anti-spoiler scrubber for Levels 1 & 2
```

---

## Project Structure

```text
.
├── .env.example
├── .gitignore
├── README.md
├── assets/
│   ├── demo_board.png
│   └── demo_target_opening.png
├── app/
│   ├── api/
│   │   └── coach/
│   │       └── route.ts
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx
├── components/
│   ├── ChessBoardPanel.tsx
│   ├── ChessCoachApp.tsx
│   ├── CoachPanel.tsx
│   ├── EvalBar.tsx
│   ├── MoveHistory.tsx
│   └── OpeningCard.tsx
├── data/
│   └── openings.json
├── lib/
│   ├── coachLogic.ts
│   ├── llmClient.ts
│   ├── openingLookup.ts
│   ├── stockfishWorker.ts
│   └── types.ts
├── public/
│   └── stockfish/
│       ├── stockfish-17.1-lite-single-03e3232.js
│       └── stockfish-17.1-lite-single-03e3232.wasm
├── tests/
│   ├── coachLogic.test.ts
│   ├── moveSelection.test.ts
│   └── openingLookup.test.ts
├── eslint.config.mjs
├── next.config.ts
├── package.json
├── postcss.config.mjs
├── tsconfig.json
└── vitest.config.ts
```

---

## Setup Instructions

1. Install dependencies:

   ```bash
   npm install
   ```

2. Configure environment variables (optional—fallback coaching works without any key):

   ```bash
   cp .env.example .env.local
   ```

   Add your key to `.env.local` to enable LLM-powered coaching:

   ```bash
   GEMINI_API_KEY=your_gemini_api_key_here
   # Or use OpenAI instead:
   # OPENAI_API_KEY=your_openai_api_key_here
   ```

3. Start the local development server:

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

4. Run tests, static checks, and a production build:

   ```bash
   npm test
   npm run typecheck
   npm run lint
   npm run build
   ```

---

## Testing & Verification

| Check | Command | Status |
| :--- | :--- | :--- |
| Unit Tests (Vitest) | `npm test` | **46/46 passing** (`coachLogic`, `openingLookup`, `moveSelection`) |
| Type Check | `npm run typecheck` | **0 errors** |
| Lint | `npm run lint` | **0 errors, 0 warnings** |
| Production Build | `npm run build` | **Succeeded** (`/` `61.1 kB` / `164 kB` First Load JS; `/api/coach` dynamic) |

---

## Deploying to Vercel

1. Push the repository to GitHub and import it into [Vercel](https://vercel.com).
2. Add optional environment variables (`GEMINI_API_KEY` or `OPENAI_API_KEY`, plus optional `COACH_PROVIDER`) in your Vercel project settings.
3. Deploy—`next.config.ts` serves `/stockfish/*.wasm` with `Content-Type: application/wasm` and immutable caching headers, and requires no cross-origin isolation headers.
