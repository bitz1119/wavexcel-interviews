# Deploying WaveXcel Interviews on Vercel

The app is split across three services:

| Part | Where | Why |
|---|---|---|
| Next.js web app | **Vercel** | Dashboard, Subject Library, chat interviews, AI reports, student portal |
| Database, logins, file storage | **Supabase** (hosted) | Postgres, Auth and Storage |
| Voice relay | **Railway, Render or Fly.io** (Docker) | Long-lived WebSocket server; Vercel cannot hold WebSockets open |

Without the voice relay everything works except voice interviews.
Students can still take chat interviews.

Read [ENV_SETUP.md](ENV_SETUP.md) first for what each variable means.

---

## 1. Supabase (hosted)

1. Create a project at https://supabase.com. Pick the region closest to your
   users (Mumbai, `ap-south-1`, for India).
2. Link the repo and apply every migration (including `008_student_portal.sql`):

   ```bash
   npx supabase@2 link --project-ref <your-project-ref>
   npx supabase@2 db push
   ```

3. **Authentication → URL Configuration**
   - **Site URL:** your production URL, e.g. `https://interviews.wavexcel.in`.
   - **Redirect URLs:** add `https://<your-domain>/**`. To test previews, also
     add `https://*-<your-team>.vercel.app/**`.
4. **Authentication → SMTP:** add your own email provider (Resend, SendGrid,
   Amazon SES…). Supabase's built-in sender is heavily rate limited. Sign-up
   emails and the student portal's 6-digit code depend on it.
5. **Storage → Settings → upload file size limit:** recordings upload straight
   from the browser to Storage. The Free plan's limit (50 MB) holds about an
   hour of audio. Raise it on paid plans if interviews run longer.

## 2. Web app on Vercel

1. In Vercel, choose **Add New → Project**, import the GitHub repo, and keep
   the detected **Next.js** settings. The build command is `npm run build`.
2. **Settings → Functions → Region:** pick the region next to your Supabase
   project (e.g. **Mumbai, `bom1`**). Every request talks to the database, so
   this matters a lot for speed.
3. **Settings → Environment Variables:** add the variables below for
   Production (and for Preview, if you use previews). Add them **before the
   first deploy**. The build loads the API routes, and it fails with
   `supabaseUrl is required` if the Supabase variables are missing.

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_ANON_KEY` | `anon` `public` key |
| `SUPABASE_SERVICE_ROLE_KEY` | `service_role` key (**secret**) |
| `DATABASE_URL` | Supabase → Project Settings → Database → connection string (only used by scripts) |
| `NEXT_PUBLIC_APP_URL` | `https://<your-domain>` |
| `SESSION_TOKEN_SECRET` | `openssl rand -base64 48`, **the same value as on the relay** |
| `OPENAI_API_KEY` **or** `GEMINI_API_KEY` (or Kimi / MiniMax) | At least one AI key |
| `NEXT_PUBLIC_VOICE_RELAY_PRIMARY` | `openai` (when using the Azure relay) |
| `NEXT_PUBLIC_OPENAI_VOICE_RELAY_URL` | `wss://<your-relay-host>` (from step 3) |
| `NEXT_PUBLIC_VOICE_RELAY_URL` | Only for the Doubao relay: `wss://<your-doubao-relay-host>` |

The Azure and Doubao keys belong only on the relay host. The web app never
reads them.

> `NEXT_PUBLIC_*` values are baked into the browser bundle at **build** time.
> After changing one, **redeploy**: Deployments → ⋯ → Redeploy.

4. Deploy. Then add your domain under **Settings → Domains**.

### What was changed so it runs well on Vercel

- **Recordings upload directly to Supabase Storage.** The browser asks
  `/api/session/upload/signed` for a one-time token, sends the file straight
  to Storage, and gets the playback link from `/api/session/upload/complete`.
  Vercel rejects request bodies over about **4.5 MB**, so recordings can't go
  through the app server. If the direct path fails, the browser falls back to
  the classic `/api/session/upload` route, which still works on self-hosted
  servers.
- **AI routes set `maxDuration = 300`** (5 minutes), so slow report
  generation, interview generation and practice feedback are not cut off.
  New Vercel projects use Fluid compute, which allows this on every plan. If
  your project has Fluid compute turned off on the Hobby plan, turn it on
  (Settings → Functions) or the deploy will reject the setting.

### Known limits on Vercel

- **Other uploads over ~4.5 MB still fail.** This covers job-description or
  resume PDFs larger than 4.5 MB and support attachments over that size.
  Normal PDFs and screenshots are far smaller.
- **Rate limits are per instance.** The built-in limiters
  (`src/lib/public-rate-limit.ts`, `src/lib/api-rate-limit.ts`) keep counts in
  memory, and Vercel runs many short-lived instances. They still slow down a
  single abusive client, but they are not exact. For strict limits, add a
  shared store such as Upstash Redis, or Vercel's firewall rate limiting.

## 3. Voice relay (Railway, Render or Fly.io)

The relay is a small Node WebSocket server. [`Dockerfile.relay`](../Dockerfile.relay)
builds it. By default it runs the **Azure OpenAI Realtime** relay, which Hindi
voice interviews need. It listens on the `PORT` your host assigns
(default `8767`).

### Environment variables on the relay host

| Variable | Value |
|---|---|
| `SESSION_TOKEN_SECRET` | **Exactly** the same value as on Vercel |
| `NEXT_PUBLIC_APP_URL` | `https://<your-domain>`. Browsers from this origin are allowed to connect |
| `RELAY_ALLOWED_ORIGINS` | Optional, comma-separated extra origins (e.g. a preview URL) |
| `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_DEPLOYMENT` | Azure OpenAI Realtime |
| `AZURE_OPENAI_VOICE` | Optional, default `ash` |
| `VOICE_ASR_PRIMARY` | `openai` |

The relay does not talk to Supabase. Transcripts are saved by the browser
through the web app.

Do **not** set `OPENAI_VOICE_RELAY_PORT` or `VOICE_RELAY_PORT` on the host:
they override `PORT`, and the host would then route traffic to the wrong port.

For the **Doubao** relay instead, set `RELAY_SCRIPT=server/voice-relay.ts`
and add the `DOUBAO_*` keys and `GEMINI_API_KEY` (see ENV_SETUP, Option B).

### Railway

1. Create a project with **New Project → Deploy from GitHub repo**.
2. **Settings → Build:** set Builder to Dockerfile and Dockerfile path to
   `Dockerfile.relay`.
3. Add the variables above under **Variables**.
4. **Settings → Networking → Generate Domain.** Your relay URL is
   `wss://<that-domain>`.

### Render

1. Create a **New → Web Service** from the repo, with Runtime set to
   **Docker** and Dockerfile path set to `./Dockerfile.relay`.
2. Add the variables. Leave **Health Check Path** empty: the relay only
   answers WebSocket upgrades, and a plain HTTP check returns 426.
3. Use at least the Starter instance. Free instances sleep and drop live calls.
4. Your relay URL is `wss://<service>.onrender.com`.

### Fly.io

```bash
fly launch --dockerfile Dockerfile.relay --internal-port 8767 --no-deploy
fly secrets set SESSION_TOKEN_SECRET=... NEXT_PUBLIC_APP_URL=https://<your-domain> \
  AZURE_OPENAI_ENDPOINT=... AZURE_OPENAI_API_KEY=... AZURE_OPENAI_DEPLOYMENT=... VOICE_ASR_PRIMARY=openai
fly deploy
```

Your relay URL is `wss://<app>.fly.dev`. Pick the `bom` region for India.

### Connect it

Set `NEXT_PUBLIC_OPENAI_VOICE_RELAY_URL=wss://<relay-host>` on Vercel and
**redeploy** the web app.

## 4. Check it works

1. Open `https://<your-domain>`, register a faculty account, and create an
   interview from the Subject Library.
2. Take it as a student in a chat interview. A report should appear.
3. Take a voice interview. The browser console should show a connection to
   your `wss://` relay. If it closes with `4401 unauthorized`, the
   `SESSION_TOKEN_SECRET` values differ between Vercel and the relay.
4. Finish an interview that has recording turned on. In Supabase Storage, the
   `recordings` bucket should contain `<sessionId>/recording-….webm`.

## Demo data

Run `npm run seed:demo` only against a **separate** demo Supabase project. It
refuses to run against a remote database unless `ALLOW_REMOTE_DEMO_SEED=1`
is set.
