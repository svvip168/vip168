create table if not exists public.member_thunder_slot_spins (
  request_id uuid primary key,
  username text not null references public.member_accounts(username) on delete cascade,
  size_index smallint not null check (size_index between 0 and 6),
  multiplier smallint not null check (multiplier between 1 and 10),
  stake numeric(18,2) not null check (stake > 0 and stake <= 1000),
  payout numeric(18,2) not null check (payout >= 0 and payout <= stake * 5000),
  seed bigint not null check (seed between 1 and 4294967295),
  outcome jsonb not null,
  balance_after numeric(18,2) not null check (balance_after >= 0),
  created_at timestamptz not null default now()
);

create index if not exists member_thunder_slot_spins_username_created_idx
  on public.member_thunder_slot_spins(username, created_at desc);

alter table public.member_thunder_slot_spins enable row level security;
revoke all on public.member_thunder_slot_spins from public, anon, authenticated;
grant all on public.member_thunder_slot_spins to service_role;

create or replace function public.member_play_thunder_slot(
  p_username text,
  p_request_id uuid,
  p_size_index smallint,
  p_multiplier smallint,
  p_stake numeric,
  p_payout numeric,
  p_seed bigint,
  p_outcome jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_existing public.member_thunder_slot_spins%rowtype;
  v_balance numeric(18,2);
  v_expected_stake numeric(18,2);
  v_current_balance numeric(18,2);
  v_debit_balance numeric(18,2);
  v_final_balance numeric(18,2);
begin
  if p_username is null or p_request_id is null
    or p_size_index is null or p_size_index not between 0 and 6
    or p_multiplier is null or p_multiplier not between 1 and 10
    or p_seed is null or p_seed not between 1 and 4294967295
    or p_payout is null or p_payout < 0 then
    raise exception 'invalid thunder slot spin';
  end if;

  v_expected_stake := round(
    (20 * (array[100,200,500,1000,2000,3000,5000])[p_size_index + 1] * p_multiplier)::numeric / 1000,
    2
  );
  if p_stake is null or round(p_stake, 2) <> v_expected_stake
    or round(p_payout, 2) > round(v_expected_stake * 5000, 2)
    or p_outcome is null or coalesce(p_outcome->>'game', '') <> 'thunder_slot'
    or coalesce((p_outcome->>'seed')::bigint, 0) <> p_seed
    or coalesce((p_outcome->>'sizeIndex')::integer, -1) <> p_size_index
    or coalesce((p_outcome->>'multiplier')::integer, -1) <> p_multiplier
    or coalesce((p_outcome->>'stake')::numeric, -1) <> v_expected_stake
    or coalesce((p_outcome->>'payout')::numeric, -1) <> round(p_payout, 2) then
    raise exception 'invalid thunder slot outcome';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_username, 0));
  select * into v_existing from public.member_thunder_slot_spins where request_id = p_request_id;
  if found then
    if v_existing.username <> p_username
      or v_existing.size_index <> p_size_index
      or v_existing.multiplier <> p_multiplier then
      raise exception 'thunder slot request id conflict';
    end if;
    select balance into v_current_balance from public.member_accounts where username = p_username for update;
    if not found then raise exception 'member not found'; end if;
    return jsonb_build_object(
      'ok', true, 'duplicate', true, 'balance', v_current_balance,
      'payout', v_existing.payout, 'outcome', v_existing.outcome
    );
  end if;

  select balance into v_balance from public.member_accounts where username = p_username for update;
  if not found then raise exception 'member not found'; end if;
  if v_balance < v_expected_stake then raise exception 'insufficient balance'; end if;

  v_debit_balance := round(v_balance - v_expected_stake, 2);
  v_final_balance := round(v_debit_balance + round(p_payout, 2), 2);
  update public.member_accounts
    set balance = v_final_balance, updated_at = now()
    where username = p_username;

  insert into public.member_balance_ledger(username, amount, balance_after, entry_type, reference, metadata)
  values(p_username, -v_expected_stake, v_debit_balance, 'thunder_slot_wager', p_request_id::text,
    jsonb_build_object('game', 'thunder_slot', 'size_index', p_size_index, 'multiplier', p_multiplier));
  if p_payout > 0 then
    insert into public.member_balance_ledger(username, amount, balance_after, entry_type, reference, metadata)
    values(p_username, round(p_payout, 2), v_final_balance, 'thunder_slot_payout', p_request_id::text,
      jsonb_build_object('game', 'thunder_slot'));
  end if;

  insert into public.member_thunder_slot_spins(
    request_id, username, size_index, multiplier, stake, payout, seed, outcome, balance_after
  ) values (
    p_request_id, p_username, p_size_index, p_multiplier, v_expected_stake,
    round(p_payout, 2), p_seed, p_outcome, v_final_balance
  );

  return jsonb_build_object(
    'ok', true, 'duplicate', false, 'balance', v_final_balance,
    'payout', round(p_payout, 2), 'outcome', p_outcome
  );
end $$;

revoke all on function public.member_play_thunder_slot(text, uuid, smallint, smallint, numeric, numeric, bigint, jsonb)
  from public, anon, authenticated;
grant execute on function public.member_play_thunder_slot(text, uuid, smallint, smallint, numeric, numeric, bigint, jsonb)
  to service_role;
