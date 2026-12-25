BEGIN;

-- Keep completed quests out of the active state and enforce that invariant
-- for every writer, including Directus API users and import scripts.
UPDATE public.game_sections
SET is_active = FALSE
WHERE completed IS TRUE
  AND is_active IS TRUE;

CREATE OR REPLACE FUNCTION public.normalize_game_section_active_state()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.completed IS TRUE THEN
    NEW.is_active := FALSE;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS game_sections_normalize_active_state
  ON public.game_sections;

CREATE TRIGGER game_sections_normalize_active_state
BEFORE INSERT OR UPDATE OF completed, is_active
ON public.game_sections
FOR EACH ROW
EXECUTE FUNCTION public.normalize_game_section_active_state();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.game_sections'::regclass
      AND conname = 'game_sections_completed_not_active'
  ) THEN
    ALTER TABLE public.game_sections
      ADD CONSTRAINT game_sections_completed_not_active
      CHECK (completed IS NOT TRUE OR is_active IS NOT TRUE);
  END IF;
END;
$$;

COMMIT;
