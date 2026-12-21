-- Link de agendamento: a cliente consulta os próprios horários marcados (dia e hora).
--
-- Pede telefone completo E nome: só com o telefone, qualquer pessoa que tivesse o número
-- da cliente saberia o dia e a hora em que ela estaria no salão.
-- Telefone sem cadastro e nome que não confere dão a mesma resposta (not_found).
-- Devolve só serviço, dia, hora e duração dos próximos horários (nada de valor ou observação).
--
-- Aplicar: npx supabase db query --linked -f supabase/sql/public_my_appointments.sql

begin;

create or replace function public.get_public_my_appointments(p_professional_id uuid, p_phone text, p_name text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_accents constant text := 'áàâãäéèêëíìîïóòôõöúùûüç';
  v_plain constant text := 'aaaaaeeeeiiiiooooouuuuc';
  v_digits text;
  v_phones text[];
  v_first_name text;
  v_client_ids uuid[];
  v_items jsonb;
begin
  if p_professional_id is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid_input');
  end if;

  v_digits := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_digits := regexp_replace(v_digits, '^0+', '');
  if char_length(v_digits) < 10 or char_length(v_digits) > 13 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_phone');
  end if;

  v_phones := array_remove(array[
    case when left(v_digits, 2) = '55' and char_length(v_digits) >= 12 then '+' || v_digits end,
    case when char_length(v_digits) <= 11 then '+55' || v_digits end
  ], null);

  -- Compara o primeiro nome digitado, sem acento e sem diferenciar maiúsculas.
  v_first_name := split_part(trim(regexp_replace(translate(lower(coalesce(p_name, '')), v_accents, v_plain), '[^a-z]+', ' ', 'g')), ' ', 1);
  if char_length(v_first_name) < 2 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_name');
  end if;

  -- Vale qualquer palavra do nome cadastrado ("Dona Maria", "Cliente Ana").
  select array_agg(c.id) into v_client_ids
  from public.clients c
  where c.user_id = p_professional_id
    and c.phone = any (v_phones)
    and v_first_name = any (regexp_split_to_array(translate(lower(coalesce(c.name, '')), v_accents, v_plain), '[^a-z]+'));

  if v_client_ids is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id,
    'date', x.date,
    'time', to_char(x.time, 'HH24:MI'),
    'service_name', x.service_name,
    'duration_minutes', x.duration_minutes
  ) order by x.date, x.time), '[]'::jsonb)
  into v_items
  from (
    select a.id, a.date, a.time, s.name as service_name, coalesce(nullif(a.duration_minutes, 0), 60) as duration_minutes
    from public.appointments a
    left join public.services s on s.id = a.service_id and s.user_id = a.user_id
    where a.user_id = p_professional_id
      and a.client_id = any (v_client_ids)
      and a.date >= (now() at time zone 'America/Sao_Paulo')::date
      and coalesce(a.status, 'pending') in ('pending', 'confirmed')
      and not coalesce(a.blocked, false)
    order by a.date, a.time
    limit 10
  ) x;

  return jsonb_build_object('ok', true, 'appointments', v_items);
end;
$fn$;

revoke all on function public.get_public_my_appointments(uuid, text, text) from public;
grant execute on function public.get_public_my_appointments(uuid, text, text) to anon, authenticated;

commit;
