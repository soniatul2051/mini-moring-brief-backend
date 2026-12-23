# Mini Morning Brief — Backend API & Importer

Express + TypeScript + Prisma + PostgreSQL backend and Python CSV market-data importer for **Mini Morning Brief**.

## Tech Stack

- **API:** Node.js 22, Express 5, TypeScript, Zod, Prisma ORM, `decimal.js`
- **Database:** PostgreSQL 16 (Neon in production)
- **Importer:** Python 3.12+, `psycopg`, standard `csv` & `logging`
- **Testing:** Vitest, Supertest, Pytest

## Project Structure

```text
server/
├── src/
│   ├── config/          # Environment configuration
│   ├── database/        # Prisma client helper
│   ├── middleware/      # Centralized error handling
│   ├── modules/
│   │   ├── brief/       # Pure decimal brief engine & /brief route
│   │   ├── instruments/ # /instruments route
│   │   └── watchlist/   # /watchlist routes
│   ├── app.ts           # Express app factory
│   └── server.ts        # HTTP server entrypoint
├── prisma/
│   ├── schema.prisma
│   └── migrations/
├── scripts/             # Python CSV importer and pytest suite
├── data/                # market_data.csv sample dataset
├── tests/               # Brief engine unit tests & API integration tests
├── Dockerfile
├── render.yaml
└── package.json
```

## Environment Variables

Copy `.env.example` to `.env`:

| Variable | Description | Example |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://postgres:postgres@localhost:5434/mini_morning_brief` |
| `TEST_DATABASE_URL` | Isolated PostgreSQL DB for integration tests | `postgresql://postgres:postgres@localhost:5434/mini_morning_brief_test` |
| `PORT` | Express listen port | `4000` |
| `NODE_ENV` | Runtime environment | `development` |
| `CORS_ORIGIN` | Allowed frontend origin(s), comma-separated | `http://localhost:3000` |

## Local Setup

1. Install Node dependencies and generate Prisma client:
   ```bash
   npm install
   npx prisma generate
   ```
2. Run database migrations:
   ```bash
   npx prisma migrate deploy
   ```
3. Import market data CSV:
   ```bash
   python3 -m venv scripts/.venv
   scripts/.venv/bin/pip install -r scripts/requirements.txt
   scripts/.venv/bin/python scripts/import_data.py data/market_data.csv
   ```
4. Start the API:
   ```bash
   npm run dev
   ```

## Running Alongside the Frontend

Run this backend on `http://localhost:4000` with `CORS_ORIGIN=http://localhost:3000`, and run the independent `client/` repository on `http://localhost:3000` with `NEXT_PUBLIC_API_URL=http://localhost:4000`.

## Running Tests & Checks

```bash
npm run typecheck
npm run lint
npm run build
npm test
scripts/.venv/bin/python -m pytest -v scripts/test_import_data.py
```

## Render Deployment

Deploy using `render.yaml` (Root Directory: `.`):
- **Build Command:** `npm ci && npx prisma generate && npm run build`
- **Start Command:** `npx prisma migrate deploy && npm start`
- **Health Check Path:** `/health`
- **Environment Variables:** `NODE_ENV=production`, `DATABASE_URL` (Neon `?sslmode=require`), `CORS_ORIGIN` (your Vercel URL)

*Note: Render's free tier spins down after 15 minutes of inactivity (~30–60s cold start).*
