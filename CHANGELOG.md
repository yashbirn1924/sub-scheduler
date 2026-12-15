# Changelog

All notable changes to Sub Scheduler are recorded here. This file is the
human-readable history; git commits hold the line-level detail.

Format follows [Keep a Changelog](https://keepachangelog.com/), and the project
aims to follow [Semantic Versioning](https://semver.org/).

## [Unreleased] — planned

- **Staff email backfill** — populate every staff record's email (the calendar
  key) from a source list via a one-off, id-keyed import.

### Added
- **Email coverage.** An *Email coverage* button on the Coverage page opens a
  preview of one email per person covering that day (their times, classes, and
  who they're covering for, with room), then sends them all from the school's
  Google Workspace via the new `email-coverage` edge function (Gmail API through
  the existing service account). Anyone covering without an email on file gets a
  warning to add it on the Roster page. Everyone is ticked by default; untick
  anyone you don't want to email (with Select all). *Send test to me* sends the
  selected emails to the signed-in admin only, subject marked "[TEST for …]".
  Per-person sent/failed status with retry, and an "Open as draft" fallback. The function requires a real signed-in
  user (not just the public anon key) and only sends to staff emails on the
  roster. Setup: Google Admin must add the `gmail.send` scope to the service
  account's domain-wide delegation; optional secrets `GMAIL_SENDER` /
  `GMAIL_SENDER_NAME`.
- **Partial-day call-outs.** Pressing *Call out* on a staff page opens a picker:
  *Full day* or *Partial day* with "Out from" / "Back at" times (snapped to the
  15-minute grid). Only classes overlapping the window open for coverage; a class
  that straddles the edge is split so just the missed part needs a cover. A
  partially-out person stays eligible to cover others outside their window.
  Shown as **PARTIAL** in the sidebar, an "Out …" tag on the Coverage page, and a
  striped window on their week grid. *Change* edits an existing call-out.
  Hosted mode: run `supabase/stage4_partial_callouts.sql` once before deploying
  (adds nullable `out_from` / `out_to` to `absences`; existing rows stay full-day).

### Security
- `freebusy` edge function now requires a real signed-in user. Previously the
  public anon/publishable key alone passed `verify_jwt`, so anyone with the key
  could query staff free/busy windows.

### Changed
- **Opens on today.** After login the app always lands on the current week with
  today selected (the coming week on weekends), and the schedule set covering
  today is picked automatically, instead of reopening the last-viewed week or
  the first set (which showed last school year).

### Fixed
- An unset or corrupt saved week can no longer render a 1970-era date; the view
  falls back to the current week.

## [0.5.0] — 2026-08-21 — Export

### Added
- Export the coverage grid and roster to **Google Sheets / CSV**, so a day's
  coverage plan can be shared or printed outside the app.

## [0.4.0] — 2026-08-07 — Calendar awareness

### Added
- **Google Calendar free/busy** — coverage is now calendar-aware: a backend Edge
  Function (service account, domain-wide delegation, `calendar.freebusy` scope
  only — no event contents) reads staff busy/free windows, and anyone booked on
  their calendar during an open block is dropped from the suggested coverers.
  Applies to the **Staff** role only (Lead/Assistant/Specialist/Sub keep their
  authoritative weekly UI schedules). A "Calendar-aware" header badge shows when
  it's active, degrading to "Calendar-aware (N of M)" when some calendars error.
- Graceful fallback: staff without an email, or on a calendar error, fall back to
  their entered schedule — no regression when the signal is missing.

### Changed
- Sidebar: primary-view items are **outlined when idle** and filled only when
  selected, so the active selection reads more clearly.

## [0.3.0] — 2026-07-29 — Hosting

### Added
- Public deploy: static frontend published to a static host, separate from the
  source repository so private config never enters version control.
- `data/hosted/seed.js` — schema-only seed (weekdays + step, empty roster) so no
  real roster is ever shipped as a static file; hosted data loads from the
  backend after login.
- `build-deploy.sh` — rebuilds the deploy artifact from source while preserving
  the private hosted config.

### Security
- Repository anonymized and audited: no keys, real data, or private branding in
  tracked files; a pre-commit hook blocks the private layer from being committed.

## [0.2.0] — 2026-07 — Normalized data model

### Added
- Relational schema behind Row-Level Security: `staff`, `schedule_sets`,
  `staff_set_membership`, `schedule_blocks`, `absences`, `coverage_overrides`.
- Diff-based saves — each edit writes only what changed, per table.
- `email` field on staff (Add/Edit forms) — the future calendar identifier.
- One-off migration from the single-document store into the tables, with a
  verification step confirming an exact round-trip.

### Changed
- Storage switched from a single JSON document to the normalized tables
  (selectable via config; the document store remains as a fallback).

## [0.1.0] — 2026-07 — Hosted backend

### Added
- Admin authentication gate before the app loads.
- Durable, access-controlled state stored in a hosted Postgres backend
  (Supabase) behind Row-Level Security, replacing browser-only storage.
- Save/sync status indicator and sign-out.

## [0.0.1] — Initial

### Added
- Static single-admin scheduling tool: 15-minute availability model, five roles,
  editable schedules, role-aware coverage suggestions, date/week awareness,
  schedule sets, and roster management. State persisted in the browser
  (localStorage).
