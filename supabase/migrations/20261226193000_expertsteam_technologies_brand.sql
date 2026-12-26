-- Make the public company identity consistent and retire uploaded legacy logos.
alter table public.site_settings
  alter column site_name set default 'ExpertsTeam Technologies',
  alter column tagline set default 'Software. Products. Technology.';

update public.site_settings
set site_name = 'ExpertsTeam Technologies',
    tagline = 'Software. Products. Technology.',
    logo_url = null,
    updated_at = now()
where id = 1;
