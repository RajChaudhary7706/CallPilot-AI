# CallPilot AI — Project Status

Last updated: 29 December 2026

## Summary

The application is built and runs locally. It has passed simulated calls with live Gemini and MySQL. **It has never taken a real phone call**, so telephony, speech recognition and voice quality are unproven.

## Verified

| Check | Result |
|---|---|
| Typecheck, server build, dashboard build | Pass |
| 56 unit and integration tests, including MySQL booking races | Pass |
| `npm run simulate`: 16 turns across 5 calls | All checks passed on the best run; earlier runs failed when Gemini was slow or out of quota |
| Dashboard API against the running server | Pass (the web page was not viewed in a browser) |

The simulation covered Hindi booking, English rescheduling, cancellation, pricing, opening hours, a repair request, a callback, an emergency and an interruption. It sends text, not audio.

## Biggest risk: model speed and quota

- Turns took 1–21 s (median 7.5 s on the last full run). The target of 1.5 s is not met.
- The Gemini key returned 503 "high demand" and 429 "quota exceeded".
- **Before a demo, use a Gemini key with billing enabled**, then measure again.

## To do before a real call (needs you)

1. Upgrade the Twilio account (ConversationRelay is not on trial accounts); request the promo code by 22 January.
2. Accept the AI/ML Features Addendum in the Twilio Console.
3. Start ngrok, set `PUBLIC_BASE_URL`, and point the number's webhook at `/twilio/voice`.
4. Set `SALON_STAFF_PHONE` and `REPAIR_STAFF_PHONE` to numbers you control.
5. Replace the demo addresses in `src/config/businesses.ts`.

## Then

- Real calls in Hindi, Hinglish and English; tune voices, filler timing and interruption.
- Test the staff transfer and unanswered-transfer callback by phone.
- Deploy, record the demo (under 3 minutes), submit.

## Choices that differ from the spec

- No `Customer` table (name and phone are stored on each booking) and no `Availability` table (computed from opening hours).
- One customer at a time per business.
- Missed calls are not tracked.
- The dashboard edits prices and repair and callback status; hours and other configuration are edited in `businesses.ts`.

## Hackathon facts

From search summaries, because `twilio.devpost.com` refuses automated access. **Read the official rules.**

- Closes 25 January 2027, 5:00 pm Pacific (26 January, 6:30 am IST).
- Needs a public repository with an open-source licence, a text description and a public YouTube video under 3 minutes.
- Unverified: judging criteria, eligibility, rules on work started before the submission period.

## Note for this machine

If every test file fails with `reading 'config'`, run the tests from PowerShell in `C:\Projects\CallPilot-AI`.
