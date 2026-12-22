-- Track exclusive listings separately from MLS identifiers.
-- Existing listings remain non-exclusive by default.
ALTER TABLE public.dv_accounting_listing_submissions
  ADD COLUMN IF NOT EXISTS exclusive_listing boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.dv_accounting_listing_submissions.exclusive_listing
  IS 'True when the listing is published as an exclusive listing and has no REALM MLS number.';
