-- Preserve the listing's pre-cancellation state so removing or unapproving
-- the last approved cancellation document can safely restore the listing.
alter table public.dv_accounting_listing_submissions
  add column if not exists status_before_cancellation text;

alter table public.dv_accounting_listing_submissions
  drop constraint if exists dv_accounting_listing_submissions_status_before_cancellation_check;

alter table public.dv_accounting_listing_submissions
  add constraint dv_accounting_listing_submissions_status_before_cancellation_check
  check (
    status_before_cancellation is null
    or status_before_cancellation in ('DRAFT','SUBMITTED','NEEDS_CHANGES','APPROVED','APPROVED_WITH_CHANGES','PUBLISHED','SOLD')
  );
