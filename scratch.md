# scratch.md

## Current Direction
Add a third offer type — `sales_coaching` (Kalibri AI: live call coaching + role play, sold to high-ticket
B2B service sellers) — and make the offer type visible/selectable everywhere a list is created, imported,
or displayed.

## Key Files
- `lib/offers.ts` — offer configs (now 3), `otherOffers()` helper
- `types/index.ts` — `OfferType` union
- `lib/scraper/score.ts` — per-offer scoring (`scoreSalesCoaching` added)
- `lib/templates.ts` + `docs/migrations/014_sales_coaching_offer.sql` — B2B Service Sellers industry template
- `components/OfferBadge.tsx` — shared offer pill
- `components/HubSpotImportModal.tsx` — offer selector on HubSpot import
- `app/api/hubspot/pull/route.ts` — stores `offer_type` on imported lists
- `app/api/lists/[id]/clone/route.ts` — clone now takes a target offer in the body
- `app/(dashboard)/lists/[id]/ListActions.tsx` — clone target picker
- `components/DashboardListsPanel.tsx`, `app/(dashboard)/lists/[id]/page.tsx` — offer shown on lists

## Decisions Made
- 2026-12-11: Keywords alone can't answer what a prospect sells, their price point, or whether they
  have a sales team. Added a qualification pass (`lib/scraper/qualify.ts`) that reads pricing /
  services / about / team / careers pages and extracts structured facts with Haiku; the
  `sales_coaching` score is computed from those facts, with keyword scoring as the fallback.
- 2026-12-11: The pass runs during the scrape, behind a cheap pre-filter, so obvious misses cost
  nothing. Model is `QUALIFY_MODEL`, default `claude-haiku-5-5`.
- 2026-12-11: Apollo/HubSpot contact titles are stored (`job_title`, `team_titles`) and a sales title
  overrides the model's `has_sales_team` conclusion.
- 2026-12-11: Third offer is `sales_coaching`, scored off booked-call signals (booking widget / Calendly,
  high-ticket engagement keywords, CRM in use, small team size), not chatbot gaps.
- 2026-12-11: HubSpot import now requires an explicit offer choice instead of silently defaulting to
  `lead_capture`; imported lists get that offer's default criteria.
- 2026-12-11: `otherOffer()` (binary) replaced by `otherOffers()` — clone posts an explicit target offer.
- 2026-12-11: Fixed criterion key mismatch — offers used `crm_emr_platform`, the criteria list uses
  `crm_emr`. Scoring now accepts both; defaults use `crm_emr`.

- 2026-12-11: Verified live against real agency sites. Haiku returns a thinking block first — reading
  `msg.content[0]` and a 900-token budget made the pass return null every time. Fixed by finding the
  text block and raising max_tokens to 2500; the same bug was fixed in the intel and sequence routes.

## What's Built
Three offer types end to end: config, scoring, intel/sequence prompts (read from config), list creation
(CSV), HubSpot import with offer marking, clone-to-another-offer, offer badges in UI.

Qualification pass for `sales_coaching`: pre-filter -> page discovery -> Haiku extraction -> fact-based
re-score -> stored jsonb, shown in the prospect's expanded row, exported as `qual_*` CSV columns, and
injected into Intel Card prompts. Contact titles captured from both CSV and HubSpot imports.

Migrations 014 and 015 are applied in Supabase (project `lead-pulse` / tlyixuevzqzkwbxqppqj), verified.
Qualification verified end to end against live agency sites (Siege Media, SmartBug) — extraction,
fact-based scoring, and hook wording all check out. Not yet run as a full list through the UI.
