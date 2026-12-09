-- Cliente fixo reserva o horário PARA SEMPRE, até a profissional desmarcar o "cliente fixo".
--
-- O app cria só os próximos horários da série (e vai renovando). As datas depois do último
-- horário criado também contam como ocupadas, calculadas pela regra da série:
--   - continua a partir do último horário da série do cliente (inclusive cancelado);
--   - frequência do cadastro (weekly | biweekly | triweekly | monthly);
--   - horário do cadastro (fixed_time), ou o do último horário da série;
--   - duração do último horário da série.
-- Dentro do período já criado vale o agendamento real: cancelar uma data libera aquela data.
--
-- Vale no link público (horários oferecidos e na hora de gravar) e para qualquer gravação
-- em appointments (trava no banco). Bloqueios da profissional continuam permitidos.
--
-- Requer: fixed_clients.sql, appointment_recurrence.sql e p1_agenda.sql já aplicados.
-- Aplicar: npx supabase db query --linked -f supabase/sql/fixed_client_reservation.sql

begin;

-- ─── Horários reservados por clientes fixos numa data ───────────────────────

create or replace function public.fixed_client_reserved_slots(p_user_id uuid, p_date date)
returns table(client_id uuid, slot_time time without time zone, duration_minutes integer)
language sql
stable
security definer
set search_path = public
as $fn$
  with last_occ as (
    select distinct on (a.client_id)
      a.client_id,
      a.date as last_date,
      coalesce(c.fixed_time, a.time) as slot_time,
      coalesce(nullif(a.duration_minutes, 0), 60) as dur,
      case
        when c.fixed_frequency in ('weekly', 'biweekly', 'triweekly', 'monthly') then c.fixed_frequency
        when a.recurrence_frequency in ('weekly', 'biweekly', 'triweekly', 'monthly') then a.recurrence_frequency
        else 'monthly'
      end as freq
    from public.appointments a
    join public.clients c on c.id = a.client_id and c.user_id = a.user_id
    where a.user_id = p_user_id
      and c.is_fixed
      and a.recurrence_id is not null
      and not coalesce(a.blocked, false)
    order by a.client_id, a.date desc, a.time desc
  )
  select l.client_id, l.slot_time, l.dur
  from last_occ l
  where p_date > l.last_date
    and case l.freq
      when 'weekly' then (p_date - l.last_date) % 7 = 0
      when 'biweekly' then (p_date - l.last_date) % 14 = 0
      when 'triweekly' then (p_date - l.last_date) % 21 = 0
      -- Todo mês no mesmo dia; em mês mais curto, no último dia (31 → 30/abr, 28/fev).
      else extract(day from p_date) = least(
        extract(day from l.last_date),
        extract(day from (date_trunc('month', p_date) + interval '1 month' - interval '1 day'))
      )
    end;
$fn$;

revoke execute on function public.fixed_client_reserved_slots(uuid, date) from public, anon, authenticated;

-- ─── Link público: horário do cliente fixo aparece como ocupado ─────────────

create or replace function public.get_public_booking_occupied_slots(p_professional_id uuid, p_date date)
returns table(slot_time time without time zone, duration_minutes integer)
language sql
security definer
set search_path = public
as $fn$
  select
    a.time as slot_time,
    coalesce(a.duration_minutes, 60) as duration_minutes
  from public.appointments a
  where a.user_id = p_professional_id
    and a.date = p_date
    and coalesce(a.status, 'pending') not in ('cancelled', 'no_show')
  union all
  select r.slot_time, r.duration_minutes
  from public.fixed_client_reserved_slots(p_professional_id, p_date) r;
$fn$;

grant execute on function public.get_public_booking_occupied_slots(uuid, date) to anon, authenticated;

-- ─── Trava no banco: ninguém grava por cima do horário do cliente fixo ──────
-- Roda depois de trg_appointments_prevent_overlap (ordem alfabética), que já segura a
-- trava do dia; o insert do link público também passa por aqui.

create or replace function public.prevent_fixed_client_slot_overlap()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_new_start int;
  v_new_end int;
begin
  -- Bloqueio da profissional, cancelado ou falta não disputam o horário.
  if coalesce(new.blocked, false) or coalesce(new.status, 'pending') in ('cancelled', 'no_show') then
    return new;
  end if;

  if new.date is null or new.time is null then
    return new;
  end if;

  -- Na edição, só confere quando muda dia, hora, duração ou quando volta a ocupar o horário.
  if tg_op = 'UPDATE'
     and new.date is not distinct from old.date
     and new.time is not distinct from old.time
     and coalesce(new.duration_minutes, 60) = coalesce(old.duration_minutes, 60)
     and coalesce(old.status, 'pending') not in ('cancelled', 'no_show') then
    return new;
  end if;

  v_new_start := extract(hour from new.time)::int * 60 + extract(minute from new.time)::int;
  v_new_end := v_new_start + coalesce(nullif(new.duration_minutes, 0), 60);

  if exists (
    select 1
    from public.fixed_client_reserved_slots(new.user_id, new.date) r
    where r.client_id is distinct from new.client_id
      and v_new_start < (extract(hour from r.slot_time)::int * 60 + extract(minute from r.slot_time)::int + r.duration_minutes)
      and (extract(hour from r.slot_time)::int * 60 + extract(minute from r.slot_time)::int) < v_new_end
  ) then
    raise exception 'horario_ocupado: horário reservado para um cliente fixo'
      using errcode = 'P0001';
  end if;

  return new;
end;
$fn$;

revoke execute on function public.prevent_fixed_client_slot_overlap() from public, anon, authenticated;

drop trigger if exists trg_appointments_respect_fixed_client on public.appointments;
create trigger trg_appointments_respect_fixed_client
  before insert or update on public.appointments
  for each row execute function public.prevent_fixed_client_slot_overlap();

commit;
