# COMMONS — dormitory shared spaces (MVP)

Mobile-first installable PWA to discover, reserve and check into shared dormitory spaces. Next.js (App Router) + TypeScript + Tailwind + PostgreSQL (Supabase-compatible). The **reservation engine lives in PostgreSQL** (`supabase/migrations`), so fairness and physical-conflict rules hold under concurrency regardless of the app.

> COMMONS is a working title. All seed data (rooms, capacities, residents, the `dorm.example` domain) is **synthetic**. Policy values are the brief's *proposed defaults* and need dormitory approval.

## Run locally (no accounts needed)

```bash
npm install
npm run db:local        # embedded Postgres on :54330, migrations + SYNTHETIC seed (keep running)
cp .env.example .env.local   # defaults already point at the local DB, AUTH_MODE=demo
npm run dev             # http://localhost:3075  (demo sign-in picker; staff: admin@/mod@dorm.example)
npm test                # 63 engine tests against a real Postgres (own embedded instance)
npm run typecheck && npm run lint && npm run build
node scripts/smoke.mjs  # requests every page as admin and a resident
```

## Architecture in one page

- **Engine**: SQL functions (`create_booking`, `cancel_booking`, `checkin`, `release_booking`, `respond_invitation`, `accept_offer`, `decide_event`, `run_lifecycle_jobs`, `admin_*`). All take the acting user explicitly and are executable by the server role only (RLS on every table, no direct client writes; verified by test).
- **Canonical conflict model**: `resource_occupancies` (leaf resources, GiST exclusion on `[start,end)`) and `person_commitments` (GiST exclusion per person). A table/area booking or closure writes every descendant leaf, so seat-vs-table-vs-closure conflicts cannot coexist. Advisory locks (sorted keys) serialise per-person/per-fairness-group recomputation.
- **Server clock** `app_now()`; UTC `timestamptz`; hours/day windows evaluated in `Europe/Rome`; 24:00 = next local midnight.
- **Errors** are structured codes: `RESOURCE_UNAVAILABLE, PERSON_OVERLAP, CHAIN_LIMIT, CHAIN_DURATION_LIMIT, DAILY_QUOTA, CAPACITY_EXCEEDED, ACCOUNT_RESTRICTED, OUTSIDE_HOURS, INVITE_EXPIRED` plus `OUTSTANDING_LIMIT, DURATION_LIMIT, INVALID_SLOT, PAST_START, OUTSIDE_WINDOW, …` (see `lib/errors.ts`).
- **Precise status semantics** (tested in `tests/engine.test.ts`): cancelled-before-start and expired holds consume no quota; no-show keeps the elapsed grace interval in the daily quota; early checkout truncates to the release time; pending invitations are not allocations; accepted participants face the same rules as the organizer; a 30-minute gap only resets a chain if the resident has no other commitment in it.
- **Policies** are versioned with effective dates (`/admin/policies`); each booking stores the policy version.

## The six spots (current product)

COMMONS is a dorm board for six walk-up spots: Blue, TV, Cinema, Piano, Table Tennis, Table Football.

- Minimum people per spot (Blue 4, TV/Cinema/Table Tennis/Table Football 2, Piano 1).
- Prime time (weekdays from 18:00, weekends from 10:00): 2 advance bookings per person **per spot** per week. A booking that starts within 30 minutes is a walk-up and is exempt. All values live in `booking_policies`.
- Joining a booking is unlimited: open the share link or scan the QR on the booking page, one tap.
- Reports carry a photo (downscaled on the phone) and go to moderators only.
- Names of the people on a booking are visible to residents on purpose.
- Watch parties: announce a match or a movie on Cinema or TV, people tap "I am in", the creator books it when enough are in and everyone joins the booking.
- Plans: general dorm plans (not a room). In-app notification for everyone, email only for residents who allow it, at most one plan email per person per 12 hours, 2 plans a day per poster. Email needs a Resend key; without one the outbox marks mail `skipped`.

Configure the spots with `supabase/spots.sql` after the migrations (capacities and hours there are assumptions). Put real photos in `public/spaces/` and set `resources.photo_url` to `/spaces/<slug>.jpg`.

## Deploy (Supabase + Vercel, when you have the accounts)

1. Create a Supabase project. Apply migrations: `supabase db push` or `DATABASE_URL=<direct connection> npm run db:migrate`. Do **not** run `supabase/local-compat.sql` or `seed.sql` there.
2. Enable Email OTP in Supabase Auth. Set env vars (see `.env.example`): `DATABASE_URL`, `AUTH_MODE=supabase`, `SESSION_SECRET`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `BOOTSTRAP_ADMIN_EMAIL`, `CRON_SECRET`, optional `RESEND_API_KEY` + `EMAIL_FROM`.
3. Deploy the Next app. Demo sign-in is force-disabled when `VERCEL_ENV=production`.
4. First sign-in of `BOOTSTRAP_ADMIN_EMAIL` becomes admin (only while no admin exists). In `/admin`: add the real email domain(s) and resident roster, create the real resources and hours, review/publish policies, provision displays — **then** open resident access (it is closed by default).
5. **Scheduled job**: call `GET/POST /api/jobs/tick` with `Authorization: Bearer $CRON_SECRET` every minute (no-shows, completion, waitlist holds, reminders, email outbox). Vercel Hobby cron is daily only: use an external scheduler or Supabase `pg_cron` calling `select run_lifecycle_jobs()` (the SQL job is idempotent; emails still need the route).

## Delivery checklist (honest status)

**Implemented and covered by automated tests (63, real PostgreSQL):** hours/grid/duration/window rules; 08:00 and 24:00 boundaries; chains incl. bridging and both sides of a gap; daily + outstanding quotas; personal overlap; shared accepted participant; equivalent-seat switching; concurrent same-slot (exactly one wins), concurrent non-overlapping quota, concurrent invitations vs headcount; area closure vs seat; event approval vs normal booking; check-in/expiry race; repeated jobs; sanctions 1/2/3+ and appeal reversal; early checkout; waitlist hold/expiry/accept; non-resident/invalid-domain; privilege and RLS checks; device token scope; DST and day boundaries; notification dedupe.

**Implemented, verified by hand in a browser (desktop width only):** sign-in, home, explore, resource detail, booking flow (review → confirm), booking detail, display mode (QR, countdown), all pages return 200 (`scripts/smoke.mjs`).

**Implemented but NOT verified here (needs real accounts/devices):** Supabase email-OTP sign-in and session refresh (`proxy.ts`); Resend email delivery (without a key the outbox marks mail `skipped`, never "sent"); PWA install and service worker (production build, HTTPS); mobile layout on a real phone; screen-reader and keyboard audit beyond the built-in semantics; Vercel/Supabase deployment.

**Simplified in the MVP:** seat bookings are single-person (no group seats/invites); waitlist is one exact slot; check-in is a static room QR (limitation shown in the UI), no rotating device challenge; no floor-plan editor (numbered seats only); web push not implemented; i18n: strings are English and not yet extracted for translation; privacy retention settings/anonymisation workflow, utilisation export, and the opt-in directory are not built (retention is a documented proposal only); intro has no audio (none shipped); photos are generated artwork.

**Not built, by design:** TV/app control, streaming credentials, casting — separate proof of concept after TV make/model/OS and service policies are verified. The display page shows status and a check-in QR only.

**Inputs still required before production** (spec §11): real domain(s) and roster process, resources/photos/capacities, TV models, approved quota values, event threshold and private-event policy, sanction/appeal policy, privacy notice and retention, email provider, hosting access.
