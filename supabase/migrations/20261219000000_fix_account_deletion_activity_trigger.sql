-- Authentication events are already read directly by the admin and creator activity RPCs.
-- Copying them into platform_activity_events is redundant and can fail during account
-- deletion when the auth event is emitted after the referenced auth.users row is gone.
drop trigger if exists platform_activity_capture on public.auth_events;
