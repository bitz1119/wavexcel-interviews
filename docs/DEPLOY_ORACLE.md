# Hosting everything on Oracle Cloud (Always Free)

This puts the **whole stack on one free Oracle server**:

```
                    ┌──────────── Oracle Ampere A1 (2 CPU / 12 GB, free) ────────────┐
 Browser ──HTTPS──▶ │ Caddy :443 ─┬─▶ web app (Next.js)          127.0.0.1:3000       │
                    │             ├─▶ voice relay (/ws/openai-voice) 127.0.0.1:8767   │
                    │             └─▶ Supabase (api.<domain>)     127.0.0.1:8000       │
                    │                  Postgres · Auth · Storage · Studio             │
                    └──────────────────────────────────────────────────────────────────┘
```

**Cost: ₹0 for hosting.** You pay only for your AI provider (Gemini has a free
tier) and a domain name, which is optional (see step 4).

> **Simpler alternative:** keep the database on **hosted Supabase** (free plan,
> Mumbai region) and run only the web app and relay on Oracle. Skip step 6,
> put the hosted project's URL host in `SUPABASE_DOMAIN`'s place (see the note
> in step 7), and apply migrations with `npx supabase@2 db push`. Self-hosting
> Supabase means **you** handle its backups and updates.

Total time: about 1–2 hours the first time.

---

## 1. Create the Oracle account

1. Sign up at https://www.oracle.com/cloud/free/. A card is needed for
   identity checks. Always Free resources are not charged.
2. **Home region: choose India West (Mumbai) or India South (Hyderabad).**
   It cannot be changed later, and free servers only exist in your home region.
3. Optional but recommended: **upgrade to Pay As You Go**. You still pay
   nothing within the Always Free limits. Free servers are much easier to get
   ("Out of capacity" errors are common otherwise), and idle servers are not
   reclaimed. Add a **budget alert** (Billing → Budgets, e.g. ₹100) so any
   accidental paid resource emails you.

## 2. Create the server

Go to **Compute → Instances → Create instance**.

| Setting | Value |
|---|---|
| Image | **Canonical Ubuntu 24.04** (the aarch64 build is picked automatically for Ampere) |
| Shape | **Ampere → VM.Standard.A1.Flex**, **2 OCPUs, 12 GB memory**. This is the whole free allowance. Do not exceed it: over-limit servers get disabled |
| Networking | Create a new VCN with a **public subnet**, and **assign a public IPv4 address** |
| SSH keys | Upload your public key (`~/.ssh/id_ed25519.pub`), or download the generated one |
| Boot volume | **100 GB** (the free allowance is 200 GB in total) |

If you get **"Out of capacity"**, try another availability domain, try again
later, or upgrade to Pay As You Go (step 1.3).

**Make the IP permanent (recommended):** in the instance's attached VNIC, go
to IPv4 addresses → edit, and switch to a **reserved public IP** (one is free).
Then your DNS doesn't break if the server is recreated.

## 3. Open ports 80 and 443

Oracle has **two** firewalls, and both must allow web traffic.

**a) Cloud firewall:** Networking → Virtual Cloud Networks → your VCN →
Security Lists → Default → **Add Ingress Rules**:

| Source CIDR | Protocol | Destination port |
|---|---|---|
| `0.0.0.0/0` | TCP | `80` |
| `0.0.0.0/0` | TCP | `443` |

Open **only** 22, 80 and 443. Supabase also listens on 8000, 5432 and 6543 on
the server. Those must stay closed to the internet.

**b) Server firewall:** Oracle's Ubuntu image blocks everything except SSH
using iptables. SSH in (`ssh ubuntu@<public-ip>`), then run:

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
```

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
```

```bash
sudo netfilter-persistent save
```

## 4. Point your domain at the server

Create two **A records** at your DNS provider, both pointing at the public IP:

| Name | Example | Used for |
|---|---|---|
| app | `interviews.example.com` | Web app and voice relay |
| api | `api.interviews.example.com` | Supabase |

**No domain?** Use sslip.io, which is free and needs no setup. Replace the dots
in your IP with dashes: `app.140-238-1-2.sslip.io` and
`api.140-238-1-2.sslip.io`. HTTPS still works, and HTTPS is required:
browsers only allow the microphone and camera on HTTPS sites.

## 5. Install Docker and get the code

On the server:

```bash
sudo apt-get update && sudo apt-get -y upgrade
```

```bash
curl -fsSL https://get.docker.com | sudo sh
```

```bash
sudo usermod -aG docker ubuntu && newgrp docker
```

Add 4 GB of swap. Building the app needs a burst of memory:

```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile && echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Get the code. For a private repo, use a GitHub deploy key or a fine-grained
read-only token:

```bash
git clone https://github.com/bitz1119/wavexcel-interviews.git ~/wavexcel-interviews
```

## 6. Run Supabase on the server

Use Supabase's official self-hosting setup. Follow their guide for the
current details: https://supabase.com/docs/guides/self-hosting/docker

```bash
git clone --depth 1 https://github.com/supabase/supabase ~/supabase-src
```

```bash
cp -r ~/supabase-src/docker ~/supabase-docker && cp ~/supabase-src/docker/.env.example ~/supabase-docker/.env
```

Edit `~/supabase-docker/.env` (`nano ~/supabase-docker/.env`).

| Setting | Value |
|---|---|
| `POSTGRES_PASSWORD` | A long random password |
| `JWT_SECRET`, `ANON_KEY`, `SERVICE_ROLE_KEY` | **Generate new ones.** Never keep the example keys. Supabase's self-hosting page shows how |
| `DASHBOARD_USERNAME`, `DASHBOARD_PASSWORD` | Login for Supabase Studio. Use a strong password, because Studio is reachable at `https://api.<domain>` |
| `SECRET_KEY_BASE`, `VAULT_ENC_KEY` | Random values (`openssl rand -base64 48`; `VAULT_ENC_KEY` needs at least 32 characters) |
| `SITE_URL` | `https://interviews.example.com` (your app domain) |
| `ADDITIONAL_REDIRECT_URLS` | `https://interviews.example.com/**` |
| `API_EXTERNAL_URL`, `SUPABASE_PUBLIC_URL` | `https://api.interviews.example.com` |
| `ENABLE_EMAIL_SIGNUP` | `true` |
| `ENABLE_EMAIL_AUTOCONFIRM` | `false` in production. Set it to `true` only for a quick test without email |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_ADMIN_EMAIL`, `SMTP_SENDER_NAME` | An email provider. Sign-up emails and the student portal's 6-digit code need it. Brevo or Resend free plans work, as does Oracle's Email Delivery service. Use port **587**: Oracle blocks outbound port 25 |

Start it:

```bash
cd ~/supabase-docker && docker compose pull && docker compose up -d
```

Check that every container is "healthy". Analytics can take a minute:

```bash
docker compose ps
```

**Apply the app's database migrations.** Run every file in order:

```bash
for f in ~/wavexcel-interviews/supabase/migrations/*.sql; do echo "== $f"; docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < "$f" || break; done
```

If a migration fails with a permission error, re-run that loop with
`-U supabase_admin` instead of `-U postgres`.

**Large recordings:** Supabase Storage's upload limit defaults to 50 MB,
about an hour of audio. To raise it, set `FILE_SIZE_LIMIT` (in bytes) on the
`storage` service in `~/supabase-docker/docker-compose.yml`, then run
`docker compose up -d` again.

## 7. Configure and start the app

```bash
cd ~/wavexcel-interviews/deploy/oracle && cp .env.example .env && nano .env
```

Fill in:

- `APP_DOMAIN`, `SUPABASE_DOMAIN`, `ACME_EMAIL`.
- `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`: the `ANON_KEY` and
  `SERVICE_ROLE_KEY` from `~/supabase-docker/.env`.
- `SESSION_TOKEN_SECRET`: generate it with `openssl rand -base64 48`.
- At least one AI key (`GEMINI_API_KEY` is the cheapest to start with).
- For voice: `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_API_KEY` and
  `AZURE_OPENAI_DEPLOYMENT`, or just `OPENAI_API_KEY` (OpenAI's Realtime API,
  model `gpt-realtime`; Azure is used when both are set). The
  **Configure voice relay** workflow can set these for you (docs/CI_CD.md).
- For Indian English and Hindi voice: `SARVAM_API_KEY` (Sarvam speech-to-text,
  text-to-speech and interviewer model). It runs as a second relay on
  `wss://APP_DOMAIN/ws/voice` and is used first when set.

> **Using hosted Supabase instead of step 6?** Set `SUPABASE_DOMAIN` to your
> project's host (`<ref>.supabase.co`) and delete the `{$SUPABASE_DOMAIN}`
> block from `Caddyfile`, because Supabase serves that domain itself.

Start everything. The first build takes about 10–15 minutes on the free
server.

Without voice:

```bash
docker compose up -d --build
```

With the voice relay:

```bash
docker compose --profile voice up -d --build
```

Caddy gets HTTPS certificates automatically within a minute. Watch it:

```bash
docker compose logs -f caddy
```

## 8. Check it works

1. Open `https://<APP_DOMAIN>`, register a faculty account, and confirm the
   email.
2. Create an interview from the **Subject Library** and take it as a student
   in a chat interview. The AI report should appear.
3. **Voice:** start a voice interview. If the browser console shows the
   socket closing with code `4401`, `SESSION_TOKEN_SECRET` is wrong.
4. **Student portal:** register at `/register/student`, enter the 6-digit
   email code, and confirm the invited interviews appear.
5. **Recordings:** after an interview with recording on, open Supabase Studio
   (`https://<SUPABASE_DOMAIN>`, using your dashboard login) → Storage →
   `recordings`.

Optional demo data, on a test install only:

```bash
cd ~/wavexcel-interviews && docker run --rm --network host -v "$PWD":/app -w /app -e SUPABASE_URL=http://127.0.0.1:8000 -e SUPABASE_SERVICE_ROLE_KEY="<SERVICE_ROLE_KEY from ~/supabase-docker/.env>" -e PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 node:22-slim sh -c "npm ci --no-audit --no-fund && npm run seed:demo"
```

It prints the demo login. It talks to Supabase on the server itself
(`127.0.0.1:8000`).

Or from GitHub, without logging in to the server: **Actions → Seed demo accounts →
Run workflow**, type `SEED`. It uses the `DEPLOY_*` secrets and runs the same
seed from the code that is already deployed. The log never shows passwords (the repo is public):
set `DEMO_PASSWORD` and `DEMO_STUDENT_PASSWORD` as repo secrets to choose them,
or read the random ones from `~/wavexcel-demo-logins.txt` on the server.

---

## Day-to-day

**Deploy automatically on every push to `main`:** set up GitHub Actions with
[CI_CD.md](CI_CD.md).

**Update by hand to the latest `main`:**

```bash
bash ~/wavexcel-interviews/deploy/oracle/deploy.sh
```

After pulling, apply any **new** migration files the same way as in step 6.

**Logs:**

```bash
cd ~/wavexcel-interviews/deploy/oracle && docker compose logs -f --tail=100 web relay
```

**Backups (do this!).** The database and uploaded files live on the server's
disk.

- Nightly database dump at 02:30. Add it with `crontab -e`:

  ```
  30 2 * * * docker exec supabase-db pg_dump -U postgres -d postgres -Fc > /home/ubuntu/backups/db-$(date +\%F).dump && find /home/ubuntu/backups -name 'db-*.dump' -mtime +14 -delete
  ```

  Run `mkdir -p ~/backups` first.
- Copy `~/backups` and `~/supabase-docker/volumes/storage` off the server
  regularly, e.g. to Oracle Object Storage (free allowance) or Google Drive
  using `rclone`.
- Oracle also offers a few free boot-volume backups (Storage → Boot Volumes
  → Create backup).

**Restarts:** every service uses `restart: unless-stopped`, so all of them come
back automatically after a reboot.

## Things to know about the free tier

- **Limits:** 2 OCPUs and 12 GB RAM in total for Ampere servers (cut from 4/24
  in mid-2026). This setup uses one server with all of it. Creating a second
  Ampere server would exceed the limit.
- **Idle reclaim:** on free (non-upgraded) accounts, Oracle may stop servers
  that are almost idle for 7 days. Real daily use usually avoids this, and
  Pay As You Go accounts are exempt.
- **Capacity:** the server is reliable once created. Getting it is the hard
  part.
- **Sizing:** this comfortably handles a college pilot with dozens of
  simultaneous interviews. AI work runs at your AI provider, not on the
  server. For hundreds of simultaneous voice calls, move to a paid server.
