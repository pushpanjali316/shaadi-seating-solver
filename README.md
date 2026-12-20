# Shaadi Seating Solver

> **Shaadi Seating tells organisers what a last-minute change will cost before they make it, and refuses to break the rules that matter.**

Seat **400 guests** at an Indian winter wedding (50 uniform round tables × 8 chairs). Keep grandparents at warm tables away from winter draughts, reserve wheelchair-accessible ramp tables, keep helpers paired with elders, separate feuding relatives, and inspect every move before committing—in a responsive **3D wedding hall** with a **2D SVG fallback**.

## Key Features
- **3-Table Demo (Trade-Off Hero):** 3 tables of 4 seats (Table A Warm, Table B Ramp, Table C open) with 9 settled guests and 2 feuding uncles. Adding a late family of 3 shows side-by-side options: **0 seated guests moved (family split)** vs **1 guest moved (family together)**.
- **400-Seat Winter Hall (`60.5m × 99m`):** 50 uniform round tables × 8 chairs arranged symmetrically in 5 rows × 5 columns per wing (`5.35m` column spacing, `10.5m` row spacing, `10.2m` central carpet aisle) with **10 warm heater tables**, **6 ramp-accessible tables**, **6 draught tables**, and **10 speaker tables**.
- **Shared Move-Budget Heuristic Solver (`shared/solver/assignSeats.js`):**
  - **Hard rules (verified independently via `validateHardRules`):** table capacity, no duplicate assignments, wheelchair access, helper co-seating, and 2-level feuds (`same-table` & `far-apart`).
  - **Weighted preferences:** warm tables for elders, draught/speaker avoidance, household cohesion, and fewest guests moved (`0`, `≤ 2`, and `≤ 6` move-budget profiles).
  - **Conflict Refusal:** When no valid seating exists, returns explicit rule conflicts (e.g., wheelchair capacity shortfall) with one-click **Undo**.
- **3D Experience (`src/scene/WeddingHall3D.js`) & 2D Fallback (`src/components/Hall2D.jsx`):**
  - Uses `THREE.InstancedMesh` for smooth 400-guest rendering, multi-layered 3D guest silhouettes, A* collision-free routing (`src/scene/pathfinding.js`), 4-beat `IncidentQueue` playback (`Pause/Resume`, `0.5× / 1× / 2×`), red dashed feud lines, and a 2D SVG floorplan fallback.
  - Export tools (`src/utils/exportPlan.js`): floorplan PNG, CSV roster, and poster print view.
- **AWS Architecture:**
  - **AWS Amplify** (`amplify.yml`) hosts the React + Vite + Three.js frontend.
  - **API Gateway** routes `/replan` requests to **AWS Lambda** (`backend/lambdas/replanHandler.mjs`).
  - **AWS Step Functions** (`backend/statemachine.asl.json`) orchestrates `ValidateHallAndRules → IsPrecheckFeasible → ComputeTradeOffPlans / BuildConflictReport`.
  - **Amazon DynamoDB** (`backend/template.yaml`) declares the `ShaadiSeatingPlans` table.

## Project Structure
```text
├── amplify.yml
├── index.html
├── package.json
├── vite.config.js
├── backend/
│   ├── lambdas/replanHandler.mjs
│   ├── statemachine.asl.json
│   └── template.yaml
├── public/models/
│   └── wedding_venue.glb
├── shared/solver/
│   ├── assignSeats.js
│   ├── assignSeats.test.js
│   └── presets.js
└── src/
    ├── App.jsx
    ├── main.jsx
    ├── styles.css
    ├── api/awsClient.js
    ├── components/
    │   ├── ChangeSheet.jsx
    │   ├── DecisionChatbot.jsx
    │   ├── Hall2D.jsx
    │   └── HudBar.jsx
    ├── scene/
    │   ├── WeddingHall3D.js
    │   └── pathfinding.js
    ├── simulation/incidentQueue.js
    └── utils/exportPlan.js
```

## Local Setup & Verification
```powershell
npm install
npm test        # 8 automated tests (3-table trade-off, 50-table spacing, A*, IncidentQueue, draught, multi-helper, conflicts)
npm run dev     # Starts Vite dev server on http://localhost:5173
npm run build   # Builds production bundle into dist/
```

## AWS Deployment
1. Deploy backend (`backend/template.yaml`) via AWS SAM (`cd backend; sam build; sam deploy --guided`) and note `HttpApiUrl`.
2. Connect this repository in **AWS Amplify Hosting** (uses `amplify.yml`) and set environment variable `VITE_API_URL` to `HttpApiUrl`.

## AI Tools Used
- **Google Antigravity** (architecture planning, constraint solver, Three.js 3D scene, 2D fallback UI, unit tests, and AWS SAM/Step Functions templates).

## Known Limits
- `assignSeats()` uses a fast move-budget heuristic (`0`, `≤ 2`, `≤ 6` moves) rather than an exact MIP/ILP solver.
- Single active coordinator per session (no real-time multi-user WebSocket locking).
- `backend/lambdas/replanHandler.mjs` currently handles direct Lambda solving when invoked via HTTP API; full Step Functions `StartSyncExecution`, DynamoDB read/write persistence, and `HttpApi` CORS configuration should be wired in `backend/template.yaml` before live cloud demo.
