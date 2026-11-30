create table projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  status text not null default 'active', -- active | retainer | wrapping | pipeline
  team text[] default '{}',
  section text not null default 'Active clients',
  created_at timestamptz default now()
);

create table tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id) on delete cascade,
  title text not null,
  week text not null default 'this', -- 'this' or 'next'
  done boolean default false,
  manually_edited boolean default false,
  created_at timestamptz default now()
);

create table blockers (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id) on delete cascade,
  text text not null,
  resolved boolean default false,
  manually_edited boolean default false,
  created_at timestamptz default now()
);

create table timeline_milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id) on delete cascade,
  title text not null,
  date date not null,
  flagged boolean default false,
  created_at timestamptz default now()
);

-- RLS disabled: personal single-user tool, anon key is server-side only, no public signup.
alter table projects disable row level security;
alter table tasks disable row level security;
alter table blockers disable row level security;
alter table timeline_milestones disable row level security;

-- Pipeline stage tracking: talks | proposal | refinement | closed_won | closed_lost | ghost
alter table projects add column pipeline_stage text;

-- Project phase tracking for active/retainer clients: discovery | strategy | design | production | delivery
alter table projects add column project_phase text;

-- Milestone kind (milestone | invoice) and completion state (e.g. invoice sent)
alter table timeline_milestones add column kind text not null default 'milestone';
alter table timeline_milestones add column completed boolean not null default false;

-- Studio-wide contractor/freelancer tracking, independent of any single client
create table contractors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text,
  end_date date not null,
  created_at timestamptz default now()
);
alter table contractors disable row level security;

-- Contractors: start date + full-time option (full-time contractors have no end date)
alter table contractors add column start_date date;
alter table contractors add column full_time boolean not null default false;
alter table contractors alter column end_date drop not null;

-- Contractors: archive for people who have finished working with the studio
alter table contractors add column if not exists archived boolean not null default false;

-- Single-row storage for Nicole's connected Google Calendar OAuth tokens.
-- One personal-use dashboard, one Google account connected -- no per-user table needed.
create table google_calendar_tokens (
  id int primary key default 1,
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  calendar_id text not null default 'primary',
  updated_at timestamptz default now(),
  constraint single_row check (id = 1)
);
alter table google_calendar_tokens disable row level security;

-- Track which calendar event backs each milestone/invoice, so we can update/delete it later.
alter table timeline_milestones add column gcal_event_id text;

-- Key intel (from meeting notes). Previously hardcoded in components/KeyIntel.tsx.
create table key_intel (
  id uuid primary key default gen_random_uuid(),
  category text not null, -- needs_decision | new_this_week | decision_locked
  client text not null,
  text text not null,
  sort_order int not null default 0,
  created_at timestamptz default now()
);
alter table key_intel disable row level security;

-- Per-client workspace link (Figma, Drive, Notion...).
alter table projects add column workspace_url text;

-- Task due dates (tasks with a date sort themselves into This / Next week).
alter table tasks add column due_date date;

-- Client pages: important links, Granola meeting notes, insights.
create table client_links (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  label text not null,
  url text not null,
  created_at timestamptz default now()
);
alter table client_links disable row level security;

create table client_meetings (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  granola_id text not null,
  title text not null,
  met_at timestamptz not null,
  points text[] not null default '{}',
  next_steps text[] not null default '{}',
  url text,
  created_at timestamptz default now(),
  unique (project_id, granola_id)
);
alter table client_meetings disable row level security;

create table client_insights (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  kind text not null default 'insight', -- insight | risk | opportunity
  text text not null,
  sort_order int not null default 0,
  created_at timestamptz default now()
);
alter table client_insights disable row level security;

alter table projects add column granola_synced_at timestamptz;

-- Monday rollover (pg_cron): undated unfinished Next week tasks move to
-- This week; unfinished This week tasks are flagged carried_over.
alter table tasks add column carried_over boolean not null default false;
create or replace function copo_weekly_rollover() returns void
language sql as $$
  update tasks set carried_over = true
   where week = 'this' and done = false and due_date is null;
  update tasks set week = 'this', carried_over = false
   where week = 'next' and done = false and due_date is null;
$$;
create extension if not exists pg_cron;
select cron.schedule('copo-weekly-rollover', '0 8 * * 1', $$select copo_weekly_rollover()$$);

-- Asana sync: link + hide (deleting a synced task hides it so the sync
-- doesn't re-add it).
alter table tasks add column asana_gid text;
create unique index tasks_asana_gid_key on tasks (asana_gid) where asana_gid is not null;
alter table tasks add column hidden boolean not null default false;

-- Free-form notes per client (client page).
alter table projects add column notes text not null default '';
alter table projects add column notes_updated_at timestamptz;

-- Manual sidebar order within each section (drag to reorder). Null sorts last.
alter table projects add column if not exists sort_order int;

-- The sync overwrites insight and key intel rows in place by slot instead of
-- deleting them. Rows it no longer needs are marked retired and hidden.
alter table client_insights add column if not exists retired boolean not null default false;
alter table key_intel add column if not exists retired boolean not null default false;
create unique index if not exists client_insights_project_slot on client_insights (project_id, sort_order);
create unique index if not exists key_intel_slot on key_intel (sort_order);

-- Client pages: things Nicole wants to cover with Adam that don't have a task yet.
-- Owned by Nicole. The sync routine never writes or deletes these.
create table if not exists discussion_points (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  text text not null,
  done boolean not null default false,
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists discussion_points_project_idx on discussion_points(project_id);
alter table discussion_points disable row level security;

-- Quarter view: invoice amounts and paid state, task completion dates,
-- a log of client moves between sections, and quarterly goals.
alter table timeline_milestones add column if not exists amount numeric(12,2);
alter table timeline_milestones add column if not exists paid boolean not null default false;

alter table tasks add column if not exists done_at timestamptz;
create or replace function copo_task_done_at() returns trigger
language plpgsql as $$
begin
  if new.done and (tg_op = 'INSERT' or not old.done) then
    new.done_at := coalesce(new.done_at, now());
  elsif not new.done then
    new.done_at := null;
  end if;
  return new;
end $$;
drop trigger if exists tasks_done_at on tasks;
create trigger tasks_done_at before insert or update of done on tasks
  for each row execute function copo_task_done_at();

create table if not exists project_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  from_section text,
  to_section text,
  from_stage text,
  to_stage text,
  created_at timestamptz not null default now()
);
create index if not exists project_events_created_idx on project_events(created_at);
alter table project_events disable row level security;

create or replace function copo_log_project_move() returns trigger
language plpgsql as $$
begin
  if new.section is distinct from old.section
     or new.pipeline_stage is distinct from old.pipeline_stage then
    insert into project_events (project_id, from_section, to_section, from_stage, to_stage)
    values (new.id, old.section, new.section, old.pipeline_stage, new.pipeline_stage);
  end if;
  return new;
end $$;
drop trigger if exists projects_log_move on projects;
create trigger projects_log_move after update of section, pipeline_stage on projects
  for each row execute function copo_log_project_move();

create table if not exists quarterly_goals (
  id uuid primary key default gen_random_uuid(),
  quarter text not null,
  text text not null,
  done boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists quarterly_goals_quarter_idx on quarterly_goals(quarter);
alter table quarterly_goals disable row level security;
