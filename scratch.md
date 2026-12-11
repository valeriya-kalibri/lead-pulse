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
- 2026-12-11: Third offer is `sales_coaching`, scored off booked-call signals (booking widget / Calendly,
  high-ticket engagement keywords, CRM in use, small team size), not chatbot gaps.
- 2026-12-11: HubSpot import now requires an explicit offer choice instead of silently defaulting to
  `lead_capture`; imported lists get that offer's default criteria.
- 2026-12-11: `otherOffer()` (binary) replaced by `otherOffers()` — clone posts an explicit target offer.
- 2026-12-11: Fixed criterion key mismatch — offers used `crm_emr_platform`, the criteria list uses
  `crm_emr`. Scoring now accepts both; defaults use `crm_emr`.

## What's Built
Three offer types end to end: config, scoring, intel/sequence prompts (read from config, unchanged code),
list creation (CSV), HubSpot import with offer marking, clone-to-another-offer, offer badges in UI.
