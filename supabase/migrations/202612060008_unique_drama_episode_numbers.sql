-- Enforce unique episode numbers at the database boundary as well as in the admin API.
-- If legacy duplicates exist, stop visibly rather than silently changing episode identity.
do $$
begin
  if exists (
    select 1
      from public.aam_drama_episodes
     group by episode_number
    having count(*) > 1
  ) then
    raise exception 'Cannot enforce episode numbering: duplicate episode_number values already exist in aam_drama_episodes. Resolve those records before applying this migration.';
  end if;
end;
$$;

create unique index if not exists aam_drama_episodes_episode_number_uidx
  on public.aam_drama_episodes (episode_number);

comment on index public.aam_drama_episodes_episode_number_uidx is
  'Prevents duplicate episode numbers across the drama series.';
