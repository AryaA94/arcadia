# Moving Westerndle's users and scores into Arcadia

Nothing here touches Westerndle's database except to read it, and nothing has been run against real data.
The tool is tested against a database with Westerndle's table layout (`backend/tests/test_migration.py`).

## What moves

| Westerndle | Arcadia | How |
|---|---|---|
| `users` | `users` | Matched on **`google_sub`** (Google's stable id), not email or row id. An existing Arcadia user is kept as is. New ones get a fresh id and friend code |
| `scores` `westerndle:daily` | `scores` `westerndle` (unverified) | `points` (1-7 win, 0 loss) is kept as `raw`; `points` becomes raw / 7 * 100. `play_key` is the date, so the one-per-day rule still holds |
| `scores` `westerndle:photo` | `scores` `westerndle-photo` | Same, out of 5. Photo mode isn't in the hub yet, so these show on profiles only |
| `imported_stats` | `imported_stats` | Copied as is. Still separate from `scores`, so it can never reach a league |

Copied rows are tagged `details.legacy = "westerndle"`. Anything else in `scores` (another `game_key`) is skipped and reported.

**Not moved, on purpose:** login sessions (everyone signs in again with Google), guest games, games in progress, feedback,
and the per-puzzle `plays` stats. Westerndle keeps running on its own, so its feedback inbox and global stats stay there.

## Old scores are imported as unverified

Decision: imported Westerndle scores are stored with `verified = false`. They show on profiles, in the score trace
and in per-game stats, but they never count in leagues or friend totals. Westerndle's signed-in scores were counted
by its server, but its README records a known gap (clear cookies, play throwaway guest games to learn the answer, then
sign in and play it "fresh"), so none of that history is trusted for competition. From the first day on the hub,
Westerndle is played on its own site and reports each finished daily game to the hub, so those scores are verified
(see PARTNER_GAMES.md).

If you ever want the history to count, re-import with `--mark-verified`. Existing rows aren't overwritten, so you would
delete the legacy rows first (`details->>'legacy' = 'westerndle'`).

## Steps

1. **Back up Westerndle's database** (Neon: create a branch, or `pg_dump`). Nothing below writes to it, but this is the rollback.
2. **Rehearse on a copy.** Restore that backup into a local Postgres (any name), then:
   ```bash
   make db
   make migrate-dry SOURCE=postgresql://user:pass@localhost:5432/westerndle_copy
   ```
   A dry run does the whole migration in a transaction, prints the counts and the check result, and rolls back.
3. **Read the report.** `users read` should equal Westerndle's user count. `scores read` = added + already there + skipped.
   The tool then checks, per person, that the points it copied equal the points it read; a mismatch exits non-zero
   and writes nothing.
4. **Apply to the dev database** and click around as a migrated user (they sign in with the same Google account):
   ```bash
   cd backend && ../.venv/bin/python -m tools.migrate_westerndle --source <url> --apply
   ```
5. **Re-run it** and confirm everything now reads "already there": it is idempotent.
6. **Cutover (only when you deploy Arcadia, which hasn't been decided):**
   put Westerndle in read-only for a minute (or pick a quiet hour), take a fresh backup, run with `--apply`
   against the Arcadia production database (`ARCADIA_ENV=prod`), verify, then point players at the hub. Westerndle's data stays
   untouched, so going back is just not switching over. Run the tool once more after cutover to catch any score
   written in between.

## Safety rails

- Source opened read-only (SQLite `mode=ro`; PostgreSQL `default_transaction_read_only`). Tested.
- The target goes through the same guard as the app: outside `prod` it must be a local database named `*_dev` or `*_test`,
  so a pasted Neon URL is refused. Tested.
- Source and target being the same database is refused.
- Dry run is the default; `--apply` is explicit.

## Check one real account first

People are matched on `google_sub`. Google issues it per Google account and it does not change, so it should match
whichever OAuth client Arcadia uses. I haven't verified that against real accounts, so rehearse with one
(sign in to Arcadia with the Google account of a migrated user and confirm their old scores are there) before cutover.
