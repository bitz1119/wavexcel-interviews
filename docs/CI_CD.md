# CI/CD with GitHub Actions

Every push to `main` is tested, then deployed to your server automatically:

```
push / merge to main
   │
   ▼
CI workflow (.github/workflows/ci.yml)
   audit · lint · type check · tests · functional tests · build
   │  only if CI passes
   ▼
Deploy workflow (.github/workflows/deploy.yml)
   SSH to the server → deploy/oracle/deploy.sh <commit>
      git reset to that exact commit
      docker compose build      (old site keeps serving)
      docker compose up -d      (swap containers, a few seconds)
      check the web app answers
```

- **Pull requests** run CI only. They never deploy.
- **Failed CI means no deploy.** A failed build or health check is shown as
  a red ❌ in the **Actions** tab. During a failed build the old containers
  keep serving.
- **One deploy at a time.** A push during a deploy waits its turn.
- **Database migrations are not automatic.** If a deploy adds files under
  `supabase/migrations/`, the job shows a yellow warning listing the exact
  commands to apply them.
- **Manual deploy:** Actions → **Deploy** → **Run workflow** (branch `main`).

This assumes the server is already set up following
[DEPLOY_ORACLE.md](DEPLOY_ORACLE.md) (Oracle Cloud, Google Cloud or any
Ubuntu VM), with the repo at `~/wavexcel-interviews` and a filled-in
`deploy/oracle/.env`.

---

## One-time setup (about 15 minutes)

### 1. Let the server pull from GitHub without a password

The repo is private, so the server needs its own **read-only deploy key**.
Run this **on the server**:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/github_deploy -N "" -C "wavexcel-server"
```

```bash
printf 'Host github.com\n  IdentityFile ~/.ssh/github_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config && chmod 600 ~/.ssh/config
```

```bash
cat ~/.ssh/github_deploy.pub
```

Copy the line it prints. On GitHub go to the repo → **Settings → Deploy keys
→ Add deploy key**. Title it `server`, paste the key, and leave **Allow write
access unticked**. Then switch the server's clone to SSH and test it:

```bash
cd ~/wavexcel-interviews && git remote set-url origin git@github.com:bitz1119/wavexcel-interviews.git && ssh -o StrictHostKeyChecking=accept-new -T git@github.com; git fetch origin main && echo "fetch OK"
```

You should see `fetch OK`. GitHub's greeting says it "does not provide shell
access", which is normal.

### 2. Give GitHub Actions a key to log in to the server

Run this **on your own computer** (Mac/PC), not on the server:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/wavexcel_actions -N "" -C anuj
```

Replace `anuj` with your username on the server (the part before `@` in the
SSH prompt).

Add the **public** key to the server:

- **Google Cloud:** Compute Engine → VM instances → your VM → **Edit** →
  **Security and access → SSH keys → Add item**. Paste the contents of
  `~/.ssh/wavexcel_actions.pub` (it ends with your username), then **Save**.
- **Oracle / any other server:** on the server, run
  `nano ~/.ssh/authorized_keys` and paste the line on a new line at the end.

Test it from your computer. It should print the server's name without
asking for a password:

```bash
ssh -i ~/.ssh/wavexcel_actions anuj@34.14.182.76 hostname
```

### 3. Add the secrets on GitHub

Go to the repo → **Settings → Secrets and variables → Actions → New repository
secret** and add:

| Secret | Value |
|---|---|
| `DEPLOY_HOST` | Your server's IP, e.g. `34.14.182.76` |
| `DEPLOY_USER` | Your server username, e.g. `anuj` |
| `DEPLOY_SSH_KEY` | The **whole** private key: the output of `cat ~/.ssh/wavexcel_actions` on your computer, including the `-----BEGIN…` and `-----END…` lines |
| `DEPLOY_KNOWN_HOSTS` | Recommended. The output of `ssh-keyscan -H 34.14.182.76` on your computer. It pins the server's identity, so Actions refuses to connect to an impostor |

Optional: if the repo is not at `~/wavexcel-interviews` on the server, add a
**variable** (Variables tab, not Secrets) `DEPLOY_PATH` with its path.

Optional: under **Settings → Environments → production**, add yourself as a
**required reviewer** to approve each deploy before it runs.

### 4. Try it

Actions → **Deploy** → **Run workflow** → branch `main` → **Run workflow**.
Open the run to watch the log. It ends with `==> Deployed <commit>`.

From now on, every merge to `main` that passes CI is live in about
10–15 minutes.

---

## Good to know

- **Deploy by hand on the server** (same script):

  ```bash
  bash ~/wavexcel-interviews/deploy/oracle/deploy.sh
  ```

- **Roll back:** on the server, run
  `bash ~/wavexcel-interviews/deploy/oracle/deploy.sh <older-commit-sha>`.
  The commit must be on `main`. Find commit ids on GitHub under **Commits**.
  The next push to `main` deploys forward again.
- **Google Cloud with OS Login turned on** ignores keys added under "SSH
  keys". If the step 2 test asks for a password or is refused, check the VM's
  metadata for `enable-oslogin=TRUE` and add the key with
  `gcloud compute os-login ssh-keys add --key-file ~/.ssh/wavexcel_actions.pub`
  instead (then use the username that command prints).
- **Voice relay:** the deploy starts it automatically when
  `AZURE_OPENAI_API_KEY` or `OPENAI_API_KEY` is set in `deploy/oracle/.env`.
  To set the key without logging in to the server, add it as a repo secret
  (`OPENAI_API_KEY`, or `AZURE_OPENAI_ENDPOINT` + `AZURE_OPENAI_API_KEY`) and
  run **Actions → Configure voice relay**. It writes the key into `.env`
  (keeping a backup) and redeploys the live commit with the relay.
- **Sarvam relay (Indian English + Hindi):** add a `SARVAM_API_KEY` repo
  secret and run the same workflow. One Sarvam key covers speech-to-text
  (`saaras:v4`), text-to-speech (`bulbul:v3`, voice `SARVAM_TTS_SPEAKER`,
  default `shubh`) and the interviewer model (`sarvam-105b-conversations`).
  The deploy then starts the `relay-sarvam` container on `/ws/voice` and the
  browser uses it first, with the OpenAI relay (if configured) as fallback.
- **Local changes on the server are discarded** on each deploy, except
  ignored files such as `deploy/oracle/.env`. Change code through GitHub,
  not on the server.
- **Firewall:** GitHub Actions connects on port **22** from GitHub's IP
  ranges. The default Google Cloud and Oracle firewalls allow SSH, so this
  usually needs nothing.
- **If a deploy fails,** open the failed run. The last lines show the build
  error or the web app's logs.
