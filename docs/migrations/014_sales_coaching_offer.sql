-- Migration 014: Sales Coaching offer (Kalibri AI)
-- Adds the third offer type and the industry template for its ICP.
-- No schema change to prospect_lists.offer_type — it is free text with a default
-- of 'lead_capture' (migration 012). Allowed values are now:
--   'lead_capture' | 'business_analytics' | 'sales_coaching'

-- Industry template for the Kalibri AI ICP: high-ticket B2B service sellers —
-- agencies, consultancies, IT/MSP and AI firms selling $3K–$25K engagements on booked calls.
INSERT INTO industry_templates (name, slug, default_keywords, sort_order)
VALUES (
  'B2B Service Sellers (Agencies & Consultants)',
  'b2b_service_sellers',
  ARRAY[
    'Monthly Retainer', 'Retainer', 'Book a Call', 'Book a Strategy Call',
    'Discovery Call', 'Strategy Session', 'Free Consultation', 'Schedule a Demo',
    'Fractional CMO', 'Fractional CTO', 'Managed Services', 'Done-For-You',
    'Growth Partner', 'White Label', 'Implementation', 'Onboarding Fee',
    'Minimum Engagement', 'Starting at $', 'Our Process', 'Case Studies'
  ],
  7
)
ON CONFLICT (slug) DO UPDATE
SET name = EXCLUDED.name,
    default_keywords = EXCLUDED.default_keywords,
    sort_order = EXCLUDED.sort_order;
