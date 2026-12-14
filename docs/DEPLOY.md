# Putting Arcadia online (Render + Neon, free)

The result is a web address anyone can open. Nobody needs GitHub, Python or Docker. People can play at once as a guest,
and sign in with Google to keep their scores, join leagues and add friends.

Free-tier limits change, so check each pricing page when you sign up. This guide was written against these:
Render's free web service sleeps after about 15 minutes with no visitors (the next visit waits 30-60 seconds), and Neon's
free database sleeps when idle and wakes in about a second.

## Before you start

1. **Install Noise Floor** if you want it live (`make import-noise-floor SRC=...`, see the README). Until then the hub
   lists a placeholder page for it. Commit and push the result.
2. **Run it locally once** (README) so you know what you're about to publish.

## 1. The database (Neon)

1. Sign up at neon.tech and **create a new project called `arcadia`**. Pick the region closest to Render's (for example
   US East). This must be a separate project from Westerndle's: Arcadia refuses to start on a database named `westerndle`.
2. On the project page, press **Connect**, tick **Connection pooling**, and copy the connection string. It looks like
   `postgresql://user:password@ep-something-pooler.region.aws.neon.tech/neondb?sslmode=require`.
   Keep it private: it is the key to the database. You'll paste it into Render in step 3.

You don't create any tables. The server builds them on its first start (`python -m app.migrate`, run by the Dockerfile).

## 2. Google sign-in (optional but recommended)

Without this, the Sign in box can't offer Google, and people can only play as guests.

1. In console.cloud.google.com create a project (or reuse Westerndle's), then **APIs & Services > OAuth consent screen**:
   User type **External**, add the app name and your email, and when you're ready **publish the app** (status "In
   production"). While it is in "Testing", only people you list can sign in. Arcadia asks only for name, email and
   picture, so Google doesn't require a review.
2. **Credentials > Create credentials > OAuth client ID > Web application.** Under **Authorized JavaScript origins**
   add your live address, for example `https://arcadia.onrender.com`. You'll know it after step 3; come back and add it,
   along with your custom domain if you buy one. No redirect URI is needed.
3. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`).

## 3. The website (Render)

1. render.com > **New > Blueprint**, connect your GitHub account, and choose the `arcadia` repository. Render reads
   `render.yaml` from the repository.
2. It asks for two values: `ARCADIA_DATABASE_URL` (the Neon string from step 1) and `GOOGLE_CLIENT_ID` (step 2, or leave
   it blank for now). `ARCADIA_SECRET` is generated for you.
3. Press **Apply**. The first build takes a few minutes. When it's live, open `https://<your-service>.onrender.com/api/health`.
   You should see `{"ok":true,"env":"prod", ...}` listing your games.
4. Open the address. Pick a game: you're playing as a guest in one click. Add the address to Google's authorized origins
   (step 2) if you haven't, then try **Sign in** and check your guest scores come across.

Every push to `main` redeploys automatically. Schema changes are applied by the migrations when the new version starts.

## 4. Keep it awake (optional, free)

A free monitor such as UptimeRobot can request `https://<your-service>.onrender.com/api/health` every 10 minutes, which
stops the 30-60 second wait for the first visitor. That check doesn't touch the database, so Neon still sleeps when
nobody is playing. Render's free plan includes enough hours to keep one service up all month.

## 5. Moving Westerndle's players (when you're ready)

See `docs/MIGRATION.md`. Run it from your own computer, rehearsing on a copy first. For the real run, point it at the
Neon `arcadia` database and give it any long secret so the production safety checks pass:

```bash
ARCADIA_ENV=prod ARCADIA_SECRET=any-long-random-text-here ARCADIA_DATABASE_URL='<neon arcadia url>' \
  python -m tools.migrate_westerndle --source '<westerndle url>'            # dry run
```

Add `--apply` only after the dry run's report looks right.

## What protects the live site

- Production refuses to start without a real `ARCADIA_DATABASE_URL`, and with a short or default `ARCADIA_SECRET`.
- The test sign-in is impossible in production, and so is a database named like Westerndle's.
- Cookies are `Secure`, `HttpOnly` and `SameSite=Lax`, and cross-site POSTs are refused.
- Guests are created at most 30 per hour per address (`ARCADIA_GUESTS_PER_HOUR`), can't join leagues or add friends,
  and never count in verified totals until they have an account.
- Browser games run in a sandbox with no network, and their scores are always unverified.
- Every response carries a content security policy, `nosniff`, a referrer policy and a permissions policy, plus HSTS over
  HTTPS. Request bodies over 64 KB are refused. The interactive API docs are off in production.
- Sign-in attempts, league and friend codes, game runs, scores and launches are rate limited (HTTP 429, with `Retry-After`).
  Limits are kept in memory, so they are per server process, which is right for one free instance.
- "Sign out everywhere" (Profile) ends every login for the account.

### Administrators

Set `ARCADIA_ADMIN_EMAILS` in Render's environment to the Google email(s) that should be administrators, separated by
commas (for example `you@gmail.com`). After you sign in with that Google account, **Profile** shows an **Admin** button.
This list is the only way to become an administrator; no page or request can grant it, and taking an email off the
list removes access at once. Guests are never administrators.

The admin area (`/admin`) has Reports, Users, Scores and an Audit log. Reading is open to any admin. Suspending a
player, restoring one, signing a player out and invalidating a score also need a sign-in from the last 30 minutes
(`ARCADIA_ADMIN_REAUTH_MINUTES`); if yours is older, the page asks you to sign in again. Every such action is written to
the audit log with who did it. Suspended players are locked out immediately but can still download their data or delete
their account.

### Check the rate-limit address once after deploying

Limits count callers by their address, read from the proxy's `X-Forwarded-For` header. A visitor can write that header,
so Arcadia only trusts the entry added by *your* proxies, counted from the right (`ARCADIA_PROXY_HOPS`, default 1).
If Render has more than one proxy in front of the app, everyone would look like one address (or the wrong entry would
be used). To check, open `https://<your-site>/api/client-ip` in a browser and compare `ip` with your real public
address (search "what is my IP"). If they differ, set `ARCADIA_PROXY_HOPS` to 2 in Render's environment and check again.

## Housekeeping

Guests who never came back pile up slowly. Clear them now and then (nothing signed-in is touched):

```bash
ARCADIA_ENV=prod ARCADIA_SECRET=any-long-random-text-here ARCADIA_DATABASE_URL='<neon arcadia url>' \
  python -m tools.prune_guests --days 60            # says what it would delete
```

Add `--apply` to delete them.

## If you outgrow the free plan

Change `plan: free` to `plan: starter` in `render.yaml` (about $7 a month, never sleeps) and move Neon to a paid
plan when you need more storage. Nothing in the code changes.
