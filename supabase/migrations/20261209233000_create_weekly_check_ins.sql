create table public.weekly_check_ins (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 100),
  department text not null check (char_length(department) between 1 and 100),
  week date not null check (extract(isodow from week) = 1),
  accomplishments text not null check (char_length(accomplishments) between 1 and 4000),
  goals text not null check (char_length(goals) between 1 and 4000),
  blockers text not null check (char_length(blockers) <= 4000),
  tools jsonb not null check (jsonb_typeof(tools) = 'array' and jsonb_array_length(tools) <= 10),
  submitted_at timestamptz not null default now()
);

create index weekly_check_ins_by_submission
  on public.weekly_check_ins (submitted_at desc, id desc);

alter table public.weekly_check_ins enable row level security;
revoke all on table public.weekly_check_ins from public, anon, authenticated, service_role;
grant select, insert on table public.weekly_check_ins to service_role;
