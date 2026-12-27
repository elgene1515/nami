-- garp-stage1 N5: a fixed search path for the trigger function, so it always
-- finds this schema's tables (Supabase's linter flags "function search path
-- mutable" otherwise). pg_temp last, so a temporary table can never stand in.
ALTER FUNCTION nami_stamp_row() SET search_path = public, pg_temp;
