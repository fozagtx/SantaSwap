# SantaSwap

Secret Santa, run by text. Add the number to your family or friends group chat. It draws names, collects wishlists and keeps everyone to the budget. No app, no sign-up.

Built for Merry Shipmas: Linq for iMessage, Nebius Token Factory for reading each message.

## How it works in the chat

| You text | SantaSwap does |
| --- | --- |
| `START` | Says hi and explains the three steps |
| `Ana, Ben, Cara` or `add Dan` | Adds people |
| `budget $30` | Sets the budget per gift |
| `I'm Ana` | Links your phone to your name (in the group chat) |
| `my wishlist: cozy socks, a good book` | Saves your wishlist |
| `draw` / `redraw` | Draws names in one loop: nobody gets themselves |
| `who` (in a private chat with the number) | Tells you your person, the budget and their wishlist |
| `status`, `remove Ben`, `reset` | What you'd expect |

In a group chat, SantaSwap stays quiet unless a message is meant for it, and it never reveals a match there.

## Endpoints

- `GET /`: public companion page with a one-tap `sms:` START button, a browser tester and the live mirror. No login.
- `GET /api/health`: status, always 200.
- `GET /api/turns`: last 5 iMessage turns. Phone numbers, emails and participant names are masked.
- `POST /api/brain`: browser tester. Body: `{"text": "Ana, Ben, Cara", "session": "any-id"}`. Same brain as iMessage. Never counted as a user.
- `POST /webhooks/linq`: Linq `message.received` webhook. Standard Webhooks signature check with a 300-second replay window, answers 200 right away, then replies in the same chat.

## The brain

When `NEBIUS_API_KEY` and `NEBIUS_MODEL_ID` are set, every message goes to Nebius Token Factory (`https://api.tokenfactory.nebius.com/v1`, OpenAI-compatible). The model turns the text into a small JSON intent. Each reply carries the real model name, latency and tokens per second, and the page shows them as a badge. If Nebius is not set up or does not answer in time, a rule-based parser takes over and the badge says so.

## Privacy

Phone numbers never leave the server and are not stored. People are kept as `u_<24 hex>` (HMAC-SHA256 with `PERSON_HASH_SECRET`). Each real iMessage user is reported once to Merry Shipmas with that hash only.

## Run it

Needs Node 20 or later. No dependencies.

```bash
cp .env.example .env   # fill in what you have
set -a; . ./.env; set +a
npm start              # http://localhost:3000
npm test
```

Everything is optional for a local run. Without Linq keys the page and the browser tester still work.

`npm run live` checks the real services: it lists the live Nebius models, sends sample texts through the real model and prints the intent with model, latency and tokens per second, then lists your Linq phone numbers. Behind an HTTPS proxy, run it with `NODE_USE_ENV_PROXY=1`.

## Settings

| Variable | What it is |
| --- | --- |
| `LINQ_PHONE_E164` | Your Linq number, like `+14155550123`. Powers the START button. |
| `LINQ_API_KEY` | Linq Partner API key, used to send replies. |
| `LINQ_WEBHOOK_SECRET` | `whsec_...` signing secret from your webhook subscription. |
| `NEBIUS_API_KEY` | Nebius Token Factory API key. |
| `NEBIUS_MODEL_ID` | An active model ID from the Token Factory catalog. |
| `PERSON_HASH_SECRET` | Any long random string. Keeps hashed ids stable across restarts. |
| `MS_PROJECT_ID`, `MS_INGEST_KEY` | From Connect your app in Merry Shipmas. Reports real users. |
| `DATA_FILE` | Optional path to keep game state on disk, like `data/state.json`. |
| `PORT` | Defaults to 3000. |

Point your Linq webhook subscription at `https://<your-host>/webhooks/linq?version=2026-02-03` for `message.received`.
