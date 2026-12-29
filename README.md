# CallPilot AI

**Your business never misses a call.** A phone receptionist that speaks Hindi, English and Hinglish, books appointments into a real database, and hands over to a person when needed. One codebase serves several businesses (a salon, an electronics repair shop and a clinic are included).

## Architecture

```mermaid
flowchart TD
    Caller --> Twilio[Twilio Voice]
    Twilio --> Relay[ConversationRelay: speech to text and back]
    Relay <-->|signed WebSocket| Server[Fastify server]
    Server --> Agent[VoiceAgent]
    Agent <--> LLM[LlmProvider: Gemini tool calling]
    Agent --> Tools[Zod-validated tools]
    Tools --> Services[Booking and availability services]
    Services --> DB[(MySQL via Prisma)]
```

Gemini decides which tool to use and words the reply. The server decides what is allowed:

- **Confirmation gate.** Booking, rescheduling and cancelling run only after the caller says yes on a later turn. A "no", "wait" or "नहीं" blocks it.
- **Identity.** The business and the caller's number come from the verified Twilio session, never from the model.
- **No double booking.** Overlapping appointments are rejected inside a transaction that locks the business row.
- **Emergencies.** Matched in code, in English, Hinglish and Hindi, and answered with 112 without calling the model.
- **Failure.** If the model fails twice, the caller is transferred or a callback is saved.

## More features

- **WhatsApp confirmations** when `TWILIO_WHATSAPP_FROM` is set.
- **Waitlist:** a cancelled slot is offered to the next person, by call and WhatsApp (`npm run demo-waitlist` sets up a demo).
- **Dashboard actions:** cancel, remind by call, call back, summarise a call.
- **Owner mode:** `OWNER_PHONE` can press 9 for today's and tomorrow's appointments. It trusts caller ID, so treat it as a demo feature.
- **Rating:** with `CALL_RATING=true`, callers rate the call from 1 to 5.

## Setup

Requires Node.js 20+, MySQL 8 and a Gemini API key.

```bash
npm install
npm --prefix web install
cp .env.example .env        # fill in the values; each is explained in the file
npx prisma migrate deploy
npx prisma generate
npm run db:seed             # loads src/config/businesses.ts (overwrites prices edited in the dashboard)
npm run build && npm run build:web
npm start                   # server and dashboard on PORT
```

For development use `npm run dev`. To chat in the terminal without a phone, use `npm run cli`.

## Testing

```bash
npm test            # unit and integration tests; the MySQL tests use DATABASE_URL
npm run simulate    # full calls against a running server, with live Gemini and MySQL
```

`simulate` sends Twilio-signed requests and speaks the caller's turns as text. It does not test telephony, speech recognition or voices.

## Connecting a real phone number

1. Use an upgraded Twilio account; ConversationRelay is not available on trial accounts.
2. In the Twilio Console, accept the Predictive and Generative AI/ML Features Addendum (Voice → Settings → Privacy & Security).
3. Expose the server over HTTPS (for example `ngrok http <PORT>`) and set `PUBLIC_BASE_URL` to that address.
4. Set the number's "A call comes in" webhook to `POST <PUBLIC_BASE_URL>/twilio/voice`.
5. Set `SALON_STAFF_PHONE` and `REPAIR_STAFF_PHONE`. Without them, callers asking for a person get a callback instead.

With one shared number, callers press 1 for the salon, 2 for the repair shop or 3 for the clinic. A returning caller is greeted by name and reminded of their next appointment.

### Trial account

ConversationRelay needs an upgraded account. To test by phone on a trial, set `VOICE_MODE=gather`, start the server and the tunnel, then run `npm run call-me`: Twilio rings your verified number. This mode uses `<Gather>` and `<Say>`, so there is less natural voice, slower turns and weaker language switching. It is for testing only.

## Endpoints

| Path | Purpose |
|---|---|
| `GET /health` | Status, including a database ping |
| `POST /twilio/voice`, `/twilio/select-business` | Incoming call TwiML |
| `POST /twilio/handoff-action`, `/twilio/dial-status` | Staff transfer and callback fallback |
| `WSS /twilio/ws` | ConversationRelay session |
| `POST /api/auth/login`, `GET /api/*`, `PATCH /api/{services,repairs,callbacks}/:id` | Dashboard |

## Deployment

The [Dockerfile](Dockerfile) applies migrations and starts the server. Use a host that supports WebSockets, set the variables from `.env.example` with `NODE_ENV=production`, and seed the database once.

## Limitations

- Each business serves one customer at a time.
- Model response time varies widely, especially on the Gemini free tier, which also has a low request quota.
- Missed calls are not tracked: calls that never reach the server are invisible to it.

## Licence

[MIT](LICENSE)
