-- garp-stage4 S3 (custom, additive): row-level security for the codes table,
-- like every other table (0001). No policies: the API connects as the owner of
-- the tables, which row-level security does not restrict, so nothing changes on
-- PGlite; on Supabase it closes the public REST access to the codes.
ALTER TABLE "auth_codes" ENABLE ROW LEVEL SECURITY;
