# CallPilot AI

**Multilingual AI Phone Receptionist** built for the **Twilio Voice AI Hackathon 2026–27 (Track 1: The Voice AI Agent)**.

CallPilot AI answers incoming phone calls in **Hindi, English, and Hinglish**, switches languages naturally mid-call, handles caller interruptions, executes **real validated booking operations** across multiple businesses from a single codebase, and transfers callers to human staff with automatic callback fallback.

---

## Architecture

```mermaid
flowchart TD
    Caller["Customer Phone Call"] --> Twilio["Twilio Programmable Voice"]
    Twilio --> Relay["Twilio ConversationRelay (STT / TTS)"]
    Relay <-->|"WSS (X-Twilio-Signature)"| WS["Fastify WebSocket Server"]
    WS --> Session["Call Session & Interruption Manager"]
    Session --> Agent["VoiceAgent + Explicit State Machine"]
    Agent --> LLM["LlmProvider Interface (GeminiProvider)"]
    Agent --> Lang["Language Manager (hi / en / hinglish)"]
    Agent --> Tools["Zod-Validated Business Tools"]
    Tools --> Services["Service Layer (Booking / Availability / Handoff)"]
    Services --> Repo["Prisma Repositories"]
    Repo --> DB[("MySQL Database")]
```

---

## Key Features

- **Multilingual Natural Conversation:** Automatic detection and mid-call switching between Hindi (`hi-IN`), Indian English (`en-IN`), and Hinglish.
- **Multi-Business Support (Single Codebase):** Independent configuration and database isolation for:
  - **Style Studio** (Salon: Haircut, Hair Spa, Facial)
  - **TechFix Repair Centre** (Repair Shop: Mobile Repair, Laptop Repair, Screen Replacement)
  - Automatic routing by incoming Twilio number, or brief `<Gather>` selection menu when sharing one demo number.
- **Safe Appointment Operations:** Check availability, create booking, find existing bookings, reschedule, and cancel — all validated with Zod and protected by an explicit confirmation gate.
- **DB-Level Concurrency Protection:** Uses Prisma transactions and a unique `slot_lock_key` (`<businessId>|<ISO_UTC>` while confirmed, `NULL` when cancelled) so two simultaneous callers can never double-book the same slot, while preserving cancelled bookings in `booking_history`.
- **Natural Interruptions & Latency Tracking:** `InterruptionManager` uses `AbortController` + monotonic generation IDs to drop stale responses on caller interruption. Real `timeToFirstTokenMs` and `totalTurnMs` are measured and logged.
- **Human Handoff & Safety:**
  - Transfers to the configured staff phone number via `<Connect action>` + `<Dial>`.
  - Saves a callback request automatically when staff is unanswered/busy.
  - Escalates after two failed attempts.
  - Immediately instructs callers to dial **112** for emergency or self-harm risk.
- **Security:** HMAC `X-Twilio-Signature` validation on both HTTP webhooks and WebSocket upgrade handshakes, masked phone numbers in structured Pino logs, 5-minute max call duration cap, and strict environment-variable secrets.

---

## Tech Stack

- **Runtime & Language:** Node.js 20+, TypeScript (strict mode)
- **Server & Realtime:** Fastify, `@fastify/websocket`, `@fastify/formbody`, `ws`
- **Telephony:** Twilio Programmable Voice & ConversationRelay (`hi-IN` & `en-IN`)
- **AI:** Google Gemini via `@google/genai` behind a provider-independent `LlmProvider` interface
- **Database:** MySQL 8 + Prisma ORM (`@prisma/client` v6)
- **Validation & Logging:** Zod, Pino
- **Testing:** Vitest (unit, Fastify injection, live WebSocket, and DB concurrency tests)

---

## Quick Start

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment variables
Copy `.env.example` to `.env` and fill in your values:
```bash
cp .env.example .env
```

| Variable | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | For live AI | Google AI Studio API key |
| `GEMINI_MODEL` | Optional | Defaults to `gemini-2.5-flash` |
| `DATABASE_URL` | For Stage 2 MySQL | e.g. `mysql://user:pass@localhost:3306/callpilot_ai` |
| `TWILIO_ACCOUNT_SID` | For live calls | Twilio Account SID |
| `TWILIO_AUTH_TOKEN` | For live calls | Used to validate `X-Twilio-Signature` |
| `TWILIO_PHONE_NUMBER` | For live calls | Incoming Twilio number |
| `PUBLIC_BASE_URL` | For live calls | Public `https://` URL (e.g. deployed host or ngrok) |
| `TWILIO_VALIDATE_SIGNATURE` | Optional | `true` in production |
| `MAX_CALL_DURATION_MS` | Optional | Defaults to `300000` (5 minutes) |

### 3. Set up MySQL & seed businesses
```bash
npm run db:generate
npm run db:migrate -- --name init
npm run db:seed
```

### 4. Run locally
```bash
# Interactive CLI simulator (works with Gemini or deterministic fallback)
npm run cli

# Fastify HTTP + ConversationRelay WebSocket server
npm run dev
```

### 5. Run tests
```bash
npm test
```

---

## API & WebSocket Endpoints

| Method / Protocol | Path | Description |
|---|---|---|
| `GET` | `/health` | Health check returning `{ status, activeCalls, timestamp }` |
| `POST` | `/twilio/voice` | Incoming Twilio voice webhook returning `<ConversationRelay>` or `<Gather>` menu TwiML |
| `POST` | `/twilio/select-business` | Handles shared-number business selection DTMF |
| `POST` | `/twilio/handoff-action` | Receives `HandoffData` after WS `end` and transfers via `<Dial>` |
| `POST` | `/twilio/dial-status` | Handles transfer status; saves callback request if unanswered |
| `WSS` | `/twilio/ws` | Twilio ConversationRelay WebSocket (`setup`, `prompt`, `interrupt`, `dtmf`, `error` ↔ `text`, `language`, `end`) |

---

## Deployment (Docker / Public Node.js Host)

This repository includes a multi-stage [Dockerfile](Dockerfile) ready for WebSocket-capable hosts (Railway, Render, Fly.io, Google Cloud Run):

1. Set all production environment variables (`PUBLIC_BASE_URL=https://<your-domain>`, `TWILIO_VALIDATE_SIGNATURE=true`, `DATABASE_URL`, `GEMINI_API_KEY`, `TWILIO_AUTH_TOKEN`).
2. Run database migrations and seed against your production MySQL instance.
3. Point your Twilio phone number's Voice Webhook (`A call comes in`) to:
   `POST https://<your-domain>/twilio/voice`
4. Verify `GET https://<your-domain>/health` returns HTTP `200`.

---

## License

Released under the [MIT License](LICENSE).
