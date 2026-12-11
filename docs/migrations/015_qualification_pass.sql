-- Migration 015: Qualification pass
-- Stores what a prospect actually sells, how they sell it, and who sells it —
-- extracted from their own pages during the scrape, plus contact titles from
-- Apollo / HubSpot. Used by the sales_coaching offer to score on facts rather
-- than keyword hits, and fed into Intel Card generation for every offer.

ALTER TABLE prospects
  ADD COLUMN IF NOT EXISTS job_title                 text,
  ADD COLUMN IF NOT EXISTS team_titles               text[],
  ADD COLUMN IF NOT EXISTS qualification             jsonb,
  ADD COLUMN IF NOT EXISTS qualification_generated_at timestamptz;

-- job_title    — title of the single contact kept for this company (Apollo/HubSpot)
-- team_titles  — every contact title seen for this company in the source list.
--                A sales title here ("Account Executive", "Closer", "Head of Sales")
--                is direct evidence the prospect runs a sales team.
-- qualification — jsonb, shape defined by the Qualification interface in types/index.ts:
--   what_they_sell, offer_model, price_band, price_evidence, sells_on_calls,
--   call_evidence, has_sales_team, sales_team_evidence, team_size_estimate,
--   material_to_upload[], pain_signals[], disqualifiers[], fit_summary, confidence,
--   pages_read[]
-- qualification_generated_at — null when the pass was skipped by the pre-filter.

CREATE INDEX IF NOT EXISTS prospects_qualification_idx
  ON prospects USING gin (qualification);
