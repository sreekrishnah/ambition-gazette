-- The person's answer to "did it turn out as you expected?" when they complete an action, scored against the sealed expected_outcome.
ALTER TABLE public.commitment_updates ADD COLUMN IF NOT EXISTS expectation text CHECK (expectation IN ('met', 'partly', 'not_met'));
