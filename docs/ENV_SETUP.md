# WaveXcel Interviews — environment setup

All settings live in **`.env.local`** in the project root (it is git-ignored —
never commit it). Copy the template to start:

```bash
cp .env.example .env.local
```

Restart `npm run dev` (and any voice relay) after changing it.

There are three levels. Start with **Level 1**, add **Level 2** for voice.

---

## Level 1 — required (dashboard, Subject Library, chat interviews, AI reports)

| Variable | What it is | Where to get it |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Database/API URL (browser) | Local: `npx supabase@2 status` → `API_URL`. Hosted: Supabase dashboard → Project Settings → API → Project URL |
| `SUPABASE_URL` | Same URL (server) | Same as above |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public "anon" key | Local: `ANON_KEY`. Hosted: Project Settings → API → `anon` `public` key |
| `SUPABASE_ANON_KEY` | Same anon key (server) | Same as above |
| `SUPABASE_SERVICE_ROLE_KEY` | Admin key — **secret, server only** | Local: `SERVICE_ROLE_KEY`. Hosted: Project Settings → API → `service_role` key |
| `DATABASE_URL` | Postgres connection (scripts) | Local: `DB_URL`. Hosted: Project Settings → Database → connection string |
| `NEXT_PUBLIC_APP_URL` | Public URL of the app | Local: `http://localhost:3000`. Production: e.g. `https://interviews.wavexcel.in` |
| `SESSION_TOKEN_SECRET` | Signs student session cookies and voice tickets | Generate once: `openssl rand -base64 48`. Use the **same value** on the web app and every voice relay |
| **One AI key** (below) | Runs the AI interviewer, report scoring and the AI interview generator | |

### AI provider — add at least one

| Variable | Provider | Notes |
|---|---|---|
| `OPENAI_API_KEY` | OpenAI — https://platform.openai.com/api-keys | **Recommended.** Used first when present. Needs billing enabled on the OpenAI account |
| `GEMINI_API_KEY` | Google Gemini — https://aistudio.google.com/apikey | Good low-cost alternative. Also the default "brain" for the Doubao voice relay |
| `KIMI_API_KEY` / `MINIMAX_API_KEY` | Moonshot Kimi / MiniMax | Optional alternatives |

With Level 1 done, students can take **chat** interviews and you get full AI
reports. Voice buttons will show but won't connect until Level 2.

---

## Level 2 — voice interviews

Students' browsers connect to a small voice server ("relay") that you run next
to the web app. Pick **one** option.

### Option A (recommended for India) — Azure OpenAI Realtime

1. In the Azure portal create an **Azure OpenAI** resource and deploy a
   realtime model (e.g. `gpt-realtime`).
2. Add to `.env.local`:

| Variable | Value |
|---|---|
| `AZURE_OPENAI_ENDPOINT` | `https://<your-resource>.openai.azure.com` |
| `AZURE_OPENAI_API_KEY` | Keys and Endpoint → Key 1 |
| `AZURE_OPENAI_DEPLOYMENT` | Your realtime deployment name (e.g. `gpt-realtime`) |
| `AZURE_OPENAI_VOICE` | Optional voice name, default `ash` |
| `VOICE_ASR_PRIMARY` | `openai` |
| `NEXT_PUBLIC_VOICE_RELAY_PRIMARY` | `openai` — so browsers go straight to this relay |
| `NEXT_PUBLIC_OPENAI_VOICE_RELAY_URL` | Local: `ws://localhost:8767`. Production: `wss://<your-domain>/ws/openai-voice` |
| `OPENAI_VOICE_RELAY_PORT` | `8767` |

3. Run the relay in a second terminal:

```bash
npm run dev:openai-voice
```

**Hindi voice interviews need this option.** Interviews whose language is
Hindi always try the Azure relay first, because Doubao (Option B) has no Hindi
voice. Keep `VOICE_ASR_PRIMARY=openai` so Hindi speech is transcribed by
OpenAI with the language pinned to Hindi. Chat interviews, reports and practice
coaching work in Hindi with any AI provider from Level 1.

### Option B — ByteDance Volcengine "Doubao" (default upstream setup)

Best voice quality in the original project, but it needs a Volcengine
(ByteDance cloud) account, which is mainly aimed at China. Needs
`DOUBAO_APP_ID`, `DOUBAO_ACCESS_TOKEN`, `DOUBAO_API_KEY`, plus
`GEMINI_API_KEY` (or `RELAY_LLM_*`) for the relay's language model, then:

```bash
npm run dev:voice
```

See `.env.example` for the full list of Doubao/Qwen tuning options.

> The **mic-test prompt** on the student onboarding screen uses Doubao TTS when it
> is configured. Without Doubao keys (e.g. Option A), the prompt is read by the
> browser's built-in voice instead, and the mic check itself runs through your relay.

---

## Level 2b — run students' code (coding questions)

Lets students **Run** their code against sample tests and **Submit** it against
hidden tests; results go into the AI report and the "Coding Tests" card.
Without it, students can still write code and the AI still reviews it — there
is just no Run button.

| Variable | Value |
|---|---|
| `CODE_RUNNER_URL` | Your Judge0 server, e.g. `http://10.0.0.5:2358` (self-hosted) or `https://judge0-ce.p.rapidapi.com` |
| `CODE_RUNNER_AUTH_TOKEN` | Judge0 `AUTHN_TOKEN` (self-hosted) or your RapidAPI key |

Setup steps, limits and a local mock: **`deploy/judge0/README.md`**.

Add test cases on any CODING question (Interviews → Content → edit the
question). Subject Library DSA questions already include them.

---

## Level 3 — optional

| Variable | Purpose |
|---|---|
| `RELAY_ALLOWED_ORIGINS` | Extra website origins allowed to open voice connections (comma-separated). `NEXT_PUBLIC_APP_URL` is always allowed |
| `SESSION_CREATE_LIMIT_PER_IP` | Interview starts allowed per IP per 10 min (default 400 — campuses share one IP) |
| `JINA_READER_API_KEY` | Higher limit when importing job descriptions from sites that block bots |
| `LOG_LEVEL` | `debug`, `info` (default), `warn`, `error` |
| `NEXT_PUBLIC_PROCTORING_WASM_URL` | Self-host the AI-proctoring runtime (default: jsDelivr copy of `@mediapipe/tasks-vision@1.2.3/wasm`) |
| `NEXT_PUBLIC_PROCTORING_MODEL_URL` | Self-host the face model (default: Google's `face_landmarker.task`) |

**AI proctoring** needs no keys. It runs in each student's browser when
"Anti-Cheating" is on for an interview (on by default for Subject Library
interviews). Only alerts are saved — no video or audio is uploaded for it.

---

## Demo accounts (for pitches)

With the local database running (`npx supabase@2 start`):

```bash
npm run seed:demo
```

It prints two logins. Both sign in at `/login`:

| Login | Who it is | What they see |
|---|---|---|
| `demo@wavexcel.test` | **Placement cell / TPO** at "Demo Institute of Technology" | 4 subject mock interviews, 8 students, AI scorecards, integrity alerts, coding-test results and the **Placement Readiness** dashboard |
| `priya.nair@student.demo-institute.test` | **Student** (one of the 8) | The **student portal**: her 3 finished mock interviews, score going up over time, her AI reports, and one new invite to start |

Re-run it any time to reset both. Choose the passwords with
`DEMO_PASSWORD=... DEMO_STUDENT_PASSWORD=... npm run seed:demo`; otherwise
random ones are printed.

The sample scorecards are written by the script, so the demo works even before
you add AI keys. The script refuses to run against a non-local database unless
`ALLOW_REMOTE_DEMO_SEED=1` is set — only do that for a dedicated demo project.

**Pitch flow:** sign in as the TPO → Subject Library (create an interview) →
Placement Readiness (batch view) → open a student's report. Then sign out and
sign in as Priya to show what the student gets.

---

## Production checklist

Deploying on Vercel? Follow [DEPLOY_VERCEL.md](DEPLOY_VERCEL.md). It covers the
web app on Vercel, hosted Supabase, and the voice relay on Railway, Render or
Fly.io.

Want everything on one free server? [DEPLOY_ORACLE.md](DEPLOY_ORACLE.md) runs
the web app, voice relay, HTTPS and self-hosted Supabase on Oracle Cloud's
Always Free tier (`deploy/oracle/`).

To deploy automatically on every push to `main`, add GitHub Actions CI/CD with
[CI_CD.md](CI_CD.md).

- Use a **hosted Supabase project** and run the migrations (`npx supabase@2 db push`).
- `NEXT_PUBLIC_APP_URL` and relay URLs must be `https://` / `wss://`.
- Set the same `SESSION_TOKEN_SECRET` on the web app and every relay.
- Keep `SUPABASE_SERVICE_ROLE_KEY`, AI keys and Azure keys only on the server —
  never in variables that start with `NEXT_PUBLIC_`.
- Run `npm run seed:demo` only against a separate demo database.
- Run Judge0 on its own VM with port 2358 reachable **only** from the web server.
