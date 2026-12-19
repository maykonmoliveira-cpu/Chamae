-- Chamaê: suporte ao login com CPF e senha.
-- Executado no projeto Supabase rteeynlktogwjbjxezwr.

create schema if not exists private;

create table if not exists private.chamae_cpf_login_attempts (
  bucket_hash text primary key,
  attempts integer not null default 0 check (attempts >= 0),
  window_started_at timestamptz not null default now(),
  locked_until timestamptz,
  updated_at timestamptz not null default now(),
  constraint chamae_cpf_login_attempts_hash_check
    check (bucket_hash ~ '^[0-9a-f]{64}$')
);

alter table private.chamae_cpf_login_attempts enable row level security;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;
revoke all on table private.chamae_cpf_login_attempts from public, anon, authenticated;
grant select, insert, update, delete on table private.chamae_cpf_login_attempts to service_role;

create or replace function public.chamae_cpf_login_rate_limit(
  p_bucket_hash text,
  p_max_attempts integer,
  p_failed boolean default false,
  p_success boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, private
as $function$
declare
  v_attempts integer;
  v_window_started timestamptz;
  v_locked_until timestamptz;
begin
  if p_bucket_hash is null or p_bucket_hash !~ '^[0-9a-f]{64}$'
     or p_max_attempts is null or p_max_attempts < 1 or p_max_attempts > 100
     or (p_failed and p_success) then
    raise exception 'Parâmetros inválidos.';
  end if;

  insert into private.chamae_cpf_login_attempts(bucket_hash)
  values (p_bucket_hash)
  on conflict (bucket_hash) do nothing;

  select attempts, window_started_at, locked_until
    into v_attempts, v_window_started, v_locked_until
  from private.chamae_cpf_login_attempts
  where bucket_hash = p_bucket_hash
  for update;

  if p_success then
    delete from private.chamae_cpf_login_attempts where bucket_hash = p_bucket_hash;
    return jsonb_build_object('allowed', true, 'locked', false, 'attempts_remaining', p_max_attempts);
  end if;

  if v_locked_until is not null and v_locked_until > now() then
    return jsonb_build_object(
      'allowed', false,
      'locked', true,
      'attempts_remaining', 0,
      'retry_after_seconds', greatest(1, ceil(extract(epoch from (v_locked_until - now())))::integer)
    );
  end if;

  if v_window_started <= now() - interval '15 minutes' or (v_locked_until is not null and v_locked_until <= now()) then
    v_attempts := 0;
    v_window_started := now();
    v_locked_until := null;
  end if;

  if p_failed then
    v_attempts := v_attempts + 1;
    if v_attempts >= p_max_attempts then
      v_locked_until := now() + interval '15 minutes';
    end if;
  end if;

  update private.chamae_cpf_login_attempts
  set attempts = v_attempts,
      window_started_at = v_window_started,
      locked_until = v_locked_until,
      updated_at = now()
  where bucket_hash = p_bucket_hash;

  return jsonb_build_object(
    'allowed', coalesce(v_locked_until is null or v_locked_until <= now(), true),
    'locked', coalesce(v_locked_until > now(), false),
    'attempts_remaining', greatest(0, p_max_attempts - v_attempts),
    'retry_after_seconds', case when v_locked_until > now()
      then greatest(1, ceil(extract(epoch from (v_locked_until - now())))::integer)
      else 0 end
  );
end;
$function$;

revoke all on function public.chamae_cpf_login_rate_limit(text, integer, boolean, boolean) from public, anon, authenticated;
grant execute on function public.chamae_cpf_login_rate_limit(text, integer, boolean, boolean) to service_role;

create unique index if not exists profiles_cpf_unique_idx
  on public.profiles (cpf)
  where cpf is not null and cpf <> '';
