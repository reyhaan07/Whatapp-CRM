# WhatsApp Listing Bot

Owners send house **photos + details on WhatsApp** → the bot checks the mandatory fields (price, area, location, ≥1 photo), asks for anything missing, then **deploys the property website immediately** and replies "✅ Your Property Website is Live!". Any later message ("Change price to 85 Lakhs", "Make the theme dark blue", new photos) updates the same site; "New property" starts another. Set `REQUIRE_APPROVAL=true` to stop at a preview and publish on OK. Buyer enquiries from the site go straight to the owner's WhatsApp and into a small CRM at `/admin`.

```
WhatsApp ─▶ /webhook (Meta) or /twilio (Twilio) ─▶ session per phone (Postgres) ─▶ photos → Postgres
                                    │ DONE
                                    ▼
                    AI vision → listing JSON (facts only from owner's text)
                                    │ missing price/area/locality? → bot asks once
                                    ▼
                 /p/<slug> page (template)  ─▶  preview link → OK → published
                                    │
                buyer enquiry form ─▶ lead saved ─▶ owner alerted on WhatsApp
```

## Try it locally in 1 minute (no accounts needed)

```bash
npm install
DRY_RUN=true AI_PROVIDER=mock npm start      # terminal 1
npm run simulate                              # terminal 2
```
The simulator sends fake WhatsApp messages (4 photos from `samples/`, details, DONE, the answer to the bot's question, EDIT, OK, a buyer enquiry) and prints every bot reply. Then open the printed `/p/...` link.
On Windows PowerShell use: `$env:DRY_RUN="true"; $env:AI_PROVIDER="mock"; npm start`

## Database: Neon (free, never needs restoring)

Supabase's free plan pauses a project after 7 idle days, and the bot stops until someone restores it. Neon's free plan
suspends the database when idle too, but wakes it automatically on the next query (about a second), so nothing is manual.

Set `NEON_DATABASE_URL` (Neon → project → **Connect** → connection string) and redeploy. On the first start the server
copies everything from the old `DATABASE_URL` into Neon once (`[migrate] ✅ copied …` in the logs), then uses Neon only.

## Free route with no verification: Telegram

The same bot also runs on Telegram, side by side with WhatsApp (same websites, database and AI).

1. In Telegram, open **@BotFather** → `/newbot` → pick a name and a username ending in `bot`. Copy the token.
2. In Render → Environment, add `TELEGRAM_BOT_TOKEN` = that token → **Save, rebuild, and deploy**.
3. On startup the server registers its own webhook (`/telegram`, protected by a secret header) and the command menu,
   and logs `[telegram] ✅ bot @yourbot ready → https://t.me/yourbot`.
4. Open the bot, press **Start**, tap **📱 Share my phone number** (used as the contact on the website), send photos,
   details, then `/done`.

Optional: `TELEGRAM_ALLOWED_IDS=12345,67890` restricts who can create listings (chat IDs appear in the logs).
Telegram has no 24-hour window or templates: site-visit alerts are always delivered.

## Fastest way to test on real WhatsApp: Twilio Sandbox

> Note: new Twilio **trial** accounts use "Try out WhatsApp", which only allows Twilio's own templates
> (error 21654 "ContentSid Required") and does not expose received photos. The bot needs an upgraded account.

No Meta developer account needed.
1. Sign up at https://www.twilio.com/try-twilio and open **Messaging → Try it out → Send a WhatsApp message** (the Sandbox).
2. From your phone, send the shown `join <code>` message to **+1 415 523 8886** on WhatsApp.
3. In Render → Environment set `WHATSAPP_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` (Console → Account Info) and `DRY_RUN=false`.
4. In the Sandbox settings, set **When a message comes in** to `https://<your-render-url>/twilio` (method **POST**) and save.
5. Send photos, details and `DONE` to the Sandbox number.

Sandbox limits: Twilio branding, ~1 message every 3 s (the bot spaces replies automatically), sessions expire after 3 days (send `join <code>` again), trial accounts send max 50 messages/day. For real customers, register your own number with Twilio or Meta (below).

Local test of the Twilio path: `DRY_RUN=true WHATSAPP_PROVIDER=twilio AI_PROVIDER=mock npm start`, then `npm run simulate:twilio`.

## Manual steps for the Meta (Cloud API) route

| # | What | Where | You get |
|---|------|-------|---------|
| 1 | Finish Meta developer registration (phone or card verification) | https://developers.facebook.com/async/registration | Developer account |
| 2 | Create app → use case **"Connect with customers through WhatsApp"** → API Setup → add your number as recipient → send test | https://developers.facebook.com/apps | `WHATSAPP_PHONE_NUMBER_ID` |
| 3 | App settings → Basic → **App secret** → Show | same app | `WHATSAPP_APP_SECRET` |
| 4 | Business Settings → **System users** → Add (Admin) → Assign assets: your app + WhatsApp account (full control) → **Generate token** with `whatsapp_business_messaging`, `whatsapp_business_management`, never expires | https://business.facebook.com/latest/settings/system_users | `WHATSAPP_TOKEN` |
| 5 | Create a Supabase project, create a login role, run `db/schema.sql` as that role (tables owned by it, RLS on) | https://supabase.com/dashboard | `DATABASE_URL` (Connect → Session pooler) |
| 6 | Create an API key | https://platform.openai.com/api-keys, https://console.anthropic.com **or** https://dashboard.cohere.com/api-keys (`AI_PROVIDER=cohere`) | AI key |
| 7 | Push this folder to a **private** GitHub repo | https://github.com/new | repo |
| 8 | Render → New → **Blueprint** → pick the repo → fill the secret values → Deploy. Then set `BASE_URL` to the Render URL and redeploy | https://dashboard.render.com | live server |
| 9 | Meta app → WhatsApp → **Configuration** → Webhook: Callback URL `https://<render-url>/webhook`, Verify token = `WHATSAPP_VERIFY_TOKEN` from Render → Verify and save → **Manage** → subscribe **messages** | developers.facebook.com | bot receives messages |
| 10 | Send "hi" to the test number from your phone ✅ | WhatsApp | |

**Before real customers (takes days — start early):**
12. Add a real phone number (fresh SIM is simplest) in WhatsApp Manager and set the display name.
13. Add a payment method in WhatsApp Manager (bot replies are billed per message).
14. Business verification in Business Settings → Security Centre (lifts the 250 unique customers / 24h limit).
15. Submit the lead-alert template (below) in WhatsApp Manager → Message templates.
16. Put a privacy-policy page URL in App settings → Basic, then switch the app to **Live**.

### Lead-alert template (step 15)
- Name: `new_enquiry` · Category: **Utility** · Language: **English (en)**
- Body:
  ```
  New enquiry for your listing {{1}}: {{2}} ({{3}}) wrote "{{4}}". Reply LEADS to see all enquiries.
  ```
- Sample values: `3BHK Apartment in Anna Nagar`, `Priya`, `+919876543210`, `Can I visit on Saturday?`

Why: WhatsApp only allows free-form messages within 24 hours of the owner's last message. Lead alerts usually arrive later, so they must use an approved template. Inside the window the bot sends a normal text.

## What owners can send

| Message | Effect |
|---|---|
| photos (+ optional captions) | Starts / adds to a listing |
| details text | BHK, sq.ft, price, locality, floor, facing, amenities… (any wording) |
| location pin | Used for the map |
| `DONE` | Builds and deploys the site (keeps asking until price, area and location are known) |
| `OK` | Publishes the preview (only with `REQUIRE_APPROVAL=true`) |
| `Change price to 85 Lakhs`, `Make the theme dark blue`, `Contact Ravi 98400 12345`, new photos, or any sentence | Updates the live site (common edits need no AI) |
| `LIST` / `LEADS` / `New property` / `HELP` | Your listings · latest site-visit requests · start another · instructions |

## Design notes
- **Two WhatsApp gateways, one bot**: `/webhook` (Meta JSON) and `/twilio` (Twilio form fields) are normalized to the same message shape, so `bot.js` doesn't know which is active. Twilio requests are verified with `X-Twilio-Signature` (HMAC-SHA1 of the public URL + sorted params), so `BASE_URL` must match the URL set in Twilio.
- **Postgres (Supabase)**: each table keeps the app object in a `jsonb` column plus real columns for filtering. Tables are owned by the app role with RLS on and no policies, so Supabase's public REST API can't read them.
- **Photos are stored in Postgres (`bytea`)** and served from `/media/<id>` with long cache headers: no extra account. The free 500 MB holds roughly 2,000 WhatsApp photos; set the Cloudinary vars to move photos to a CDN later.
- **Webhook replies 200 immediately**, work happens after. Meta retries slow webhooks; duplicate message IDs are ignored (`processed_messages`, 7-day TTL).
- **Per-phone queue**: photos arrive as separate, simultaneous webhooks; one queue per phone keeps the session consistent.
- **AI returns JSON, not HTML**: a fixed template renders every listing, so pages stay consistent, safe, and cheap. Prompt forbids invented features; facts come only from the owner's text, and text rules (`src/parse.js`) fill any gaps.
- **One app, many listings**: `/p/:slug` reads from the DB. No deploy per listing.
- Pages are `noindex` while in preview; published pages have Open Graph tags so WhatsApp shows a photo preview of the link.

## Files
`src/server.js` routes · `src/bot.js` conversation · `src/ai.js` AI extraction/edit · `src/parse.js` text rules & formatting · `src/render.js` HTML pages · `src/store.js` Postgres / memory · `db/schema.sql` tables · `src/storage.js` photos: Postgres (default) / Cloudinary (optional) / local · `src/whatsapp.js` WhatsApp client (Meta Cloud API + Twilio) · `scripts/simulate.mjs` end-to-end test
