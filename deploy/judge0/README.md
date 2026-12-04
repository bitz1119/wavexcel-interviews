# Code runner (Judge0) for WaveXcel

Students' Run / Submit buttons send code to a **Judge0** server, which compiles
and runs it in an isolated sandbox with CPU, memory and time limits. Student
code never runs on the web server.

Judge0 CE is open source (GPL-3.0) and free to self-host. It runs as its own
service, so the licence does not affect the WaveXcel code.

## Option A — self-host (recommended, no per-run fees)

Use a **separate small Linux VM** (2 vCPU / 4 GB RAM is enough for a class;
scale up for campus-wide drives). Do not run it on the web server.

1. Follow the deployment steps in Judge0's own README for the current release
   (https://github.com/judge0/judge0 → "Deploy"). In short: download the release
   zip, edit `judge0.conf`, then `docker compose up -d db redis`, wait a few
   seconds, and `docker compose up -d`.
2. In `judge0.conf` set strong values for `REDIS_PASSWORD`, `POSTGRES_PASSWORD`
   and **`AUTHN_TOKEN`** (any long random string, e.g. `openssl rand -hex 32`).
3. Judge0 1.13 needs **cgroup v1**. On Ubuntu 22.04+ add
   `systemd.unified_cgroup_hierarchy=0` to `GRUB_CMDLINE_LINUX` in
   `/etc/default/grub`, run `sudo update-grub` and reboot. (Judge0's README
   covers this; follow it if it differs.)
4. Keep port 2358 **private**: allow it only from your web server (security
   group / firewall), never from the internet.
5. Check it works from the web server:
   ```bash
   curl -H "X-Auth-Token: $AUTHN_TOKEN" http://<judge0-private-ip>:2358/languages | head
   ```
6. On the web server set:
   ```
   CODE_RUNNER_URL=http://<judge0-private-ip>:2358
   CODE_RUNNER_AUTH_TOKEN=<the AUTHN_TOKEN>
   ```

## Option B — hosted Judge0 (quick start, pay per run)

Subscribe to Judge0 CE on RapidAPI and set:

```
CODE_RUNNER_URL=https://judge0-ce.p.rapidapi.com
CODE_RUNNER_AUTH_TOKEN=<your RapidAPI key>
```

WaveXcel sends the RapidAPI headers automatically for `rapidapi.com` hosts.

## Option C — Wandbox (free, no account or card)

[Wandbox](https://wandbox.org) is a free public compiler service. On the web
server set only:

```
CODE_RUNNER_URL=https://wandbox.org
```

No key is needed. Test cases (including hidden ones) stay on your server; only
the student's code and one test input are sent per run.

Know the limits before relying on it:

- **About 10 runs a minute for the whole site.** Wandbox refuses this server's
  IP for ~60 s after roughly 10 quick requests, and each test case is one run
  (Submit on a 6-case question = 6). WaveXcel queues runs site-wide (at most
  `WANDBOX_MAX_PER_MINUTE`, default 9, waiting up to `WANDBOX_MAX_QUEUE_WAIT_MS`,
  default 45 s) and tells students when it is busy.
- **Slow for compiled languages:** Wandbox compiles on every run, so a Java or
  C++ Submit takes ~30-40 s; Python/JavaScript ~10-15 s.
- **No uptime guarantee**, and student code is sent to a third party.
- Runaway programs are stopped after `CODE_RUNNER_REQUEST_TIMEOUT_MS`
  (default 25 s for Wandbox) and reported as a time limit.

Good for demos and light practice. For a class submitting at once, use Option A.

## Limits (optional)

| Variable | Default | Meaning |
|---|---|---|
| `CODE_RUNNER_CPU_TIME_LIMIT` | `2` | CPU seconds per test case |
| `CODE_RUNNER_MEMORY_LIMIT_KB` | `128000` | Memory per test case |
| `CODE_RUNS_PER_SESSION` | `60` | Run + Submit calls per student session per 10 min |
| `CODE_RUNS_PER_IP` | `600` | Per IP per 10 min (campuses share an IP) |

Each Submit runs every test case, so one Submit of a 6-case question is 6 runs
on Judge0.

## Local development without Judge0

`npx tsx tests/fixtures/mock-judge0.ts` starts a canned stand-in on port 2358
that never executes code — it returns the catalog's expected answers once the
starter code's `TODO` is replaced. Set `CODE_RUNNER_URL=http://127.0.0.1:2358`.
It is only for clicking through the UI.
