-- Allow episode numbers to restart at 001 inside each independent movie project.
alter table public.aam_drama_episodes
  add column if not exists movie_project_id uuid;

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conname = 'aam_drama_episodes_movie_project_id_fkey'
       and conrelid = 'public.aam_drama_episodes'::regclass
  ) then
    alter table public.aam_drama_episodes
      add constraint aam_drama_episodes_movie_project_id_fkey
      foreign key (movie_project_id)
      references public.aam_movie_studio_projects(id)
      on delete restrict;
  end if;
end;
$$;

-- Preserve global uniqueness for legacy rows without a project, while allowing
-- the same episode number in different projects.
drop index if exists public.aam_drama_episodes_episode_number_uidx;

create unique index if not exists aam_drama_episodes_legacy_number_uidx
  on public.aam_drama_episodes (episode_number)
  where movie_project_id is null;

create unique index if not exists aam_drama_episodes_project_number_uidx
  on public.aam_drama_episodes (movie_project_id, episode_number)
  where movie_project_id is not null;

create index if not exists aam_drama_episodes_movie_project_idx
  on public.aam_drama_episodes (movie_project_id, episode_number);
