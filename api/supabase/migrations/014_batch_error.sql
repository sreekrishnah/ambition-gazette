-- Why a daily batch failed, so a failed day is explained in the table instead of only in server logs.
ALTER TABLE public.batch_runs ADD COLUMN IF NOT EXISTS error text;
