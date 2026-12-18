-- The API telemetry writer was removed from the application. Drop the table so
-- old cached clients cannot continue inserting usage events and consuming DB egress.
DROP TABLE IF EXISTS public.api_request_usage CASCADE;
NOTIFY pgrst, 'reload schema';
