-- DESTRUCTIVE. Not applied automatically. Run by hand, only on a database whose data has been moved to Relate or is disposable.
-- These tables are no longer read or written by the app: stories, developments, sources, judgements, decisions, tracking,
-- feedback and memory are nodes and edges in Relate. Dropping them cannot be undone; take a backup first.
DROP FUNCTION IF EXISTS public.match_stories(vector, integer, double precision);
DROP FUNCTION IF EXISTS public.match_developments(vector, integer, double precision);
DROP FUNCTION IF EXISTS public.match_memory(uuid, vector, integer);

DROP TABLE IF EXISTS public.memory_events CASCADE;
DROP TABLE IF EXISTS public.user_memory CASCADE;
DROP TABLE IF EXISTS public.feedback CASCADE;
DROP TABLE IF EXISTS public.tracked_stories CASCADE;
DROP TABLE IF EXISTS public.assumption_decisions CASCADE;
DROP TABLE IF EXISTS public.assumption_signals CASCADE;
DROP TABLE IF EXISTS public.ambition_assumptions CASCADE;
DROP TABLE IF EXISTS public.world_coverage CASCADE;
DROP TABLE IF EXISTS public.story_sources CASCADE;
DROP TABLE IF EXISTS public.developments CASCADE;
DROP TABLE IF EXISTS public.stories CASCADE;
DROP TABLE IF EXISTS public.articles CASCADE;
