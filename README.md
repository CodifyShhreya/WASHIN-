# WASHIN

Automated SMS for laundry and wash businesses. Customers get texts automatically; staff manage everything from a dashboard.

## What it does
- **Booking confirmation** text when an order is created
- **Status texts** when staff move an order to washing, ready, or delivered
- **Automatic reminders** before pickup, and a nudge 24h after an order is ready
- **Two-way replies**: customers text `STATUS`, `CANCEL`, `STOP`, or `START`
- **Broadcasts** to open-order customers or everyone, with opt-out respected
- **Mock mode**: with no Twilio keys, texts are logged instead of sent, so you can test for free

## Run it
```bash
npm install
cp .env.example .env     # fill in values
npm start                # http://localhost:3000
```

## Connect Twilio
1. Add `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` to `.env`.
2. Deploy to a public https URL (Render, Railway, Fly.io) and set `PUBLIC_URL`.
3. In the Twilio console, set your number's incoming message webhook to `POST https://YOUR_URL/webhooks/sms`.
   (Locally, use `ngrok http 3000`.)

## Structure
```
server.js          Express app, API routes, Twilio webhook
lib/sms.js         Send + log messages (Twilio or mock)
lib/templates.js   All SMS wording in one place
lib/scheduler.js   Cron job: reminders and nudges
lib/store.js       JSON-file storage (data/db.json)
public/index.html  Dashboard
```

## Notes before going live
- Set `ADMIN_PASS`; the dashboard and API use basic auth.
- Get customer consent before texting, and follow local SMS rules (TCPA in the US, TDRA in the UAE; some countries require pre-registered sender IDs).
- JSON storage suits a single shop. Move to Postgres or SQLite for scale.
