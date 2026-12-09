import { toLocalYmd } from './dashboardStats'

export const RECURRING_FREQUENCY_OPTIONS = [
  { value: 'weekly', label: 'Toda semana' },
  { value: 'biweekly', label: 'A cada 15 dias' },
  { value: 'triweekly', label: 'A cada 3 semanas' },
  { value: 'monthly', label: 'Todo mês' },
]

export const RECURRING_FREQUENCY_LABELS = RECURRING_FREQUENCY_OPTIONS.reduce(
  (acc, o) => ({ ...acc, [o.value]: o.label }), {}
)

export const DEFAULT_RECURRING_FREQUENCY = 'monthly'

/** Quantos agendamentos futuros são criados automaticamente ao marcar um cliente como fixo. */
export const FIXED_CLIENT_FUTURE_OCCURRENCES = 5

export const WEEKDAY_LABELS_FULL = [
  'Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado',
]

const RECURRING_FREQUENCY_VALUES = new Set(RECURRING_FREQUENCY_OPTIONS.map((o) => o.value))

export const normalizeRecurringFrequency = (value) =>
  RECURRING_FREQUENCY_VALUES.has(value) ? value : DEFAULT_RECURRING_FREQUENCY

const shiftYmdByDays = (ymd, days) => {
  const [y, m, d] = ymd.split('-').map(Number)
  const date = new Date(y, m - 1, d, 12)
  date.setDate(date.getDate() + days)
  return toLocalYmd(date)
}

const shiftYmdByMonths = (ymd, months) => {
  const [y, m, d] = ymd.split('-').map(Number)
  const date = new Date(y, m - 1, d, 12)
  const targetMonthIndex = date.getMonth() + months
  date.setMonth(targetMonthIndex)
  const normalizedTarget = ((targetMonthIndex % 12) + 12) % 12
  // Se o mês de destino não tem esse dia (ex.: 31 em abril), o JS estoura pro mês
  // seguinte — nesse caso, volta pro último dia do mês pretendido.
  if (date.getMonth() !== normalizedTarget) date.setDate(0)
  return toLocalYmd(date)
}

/** Próxima data (YYYY-MM-DD) de um cliente fixo, dada a data anterior e a frequência. */
export const addRecurringInterval = (ymd, frequency) => {
  const freq = normalizeRecurringFrequency(frequency)
  if (freq === 'weekly') return shiftYmdByDays(ymd, 7)
  if (freq === 'biweekly') return shiftYmdByDays(ymd, 14)
  if (freq === 'triweekly') return shiftYmdByDays(ymd, 21)
  return shiftYmdByMonths(ymd, 1)
}

// ─── CLIENTE FIXO: RESERVA PERMANENTE + RENOVAÇÃO DA SÉRIE ──────────────────
// O cliente fixo segura o horário PARA SEMPRE, até a profissional desmarcar o "cliente fixo".
// - Os próximos FIXED_CLIENT_FUTURE_OCCURRENCES horários existem como agendamentos reais
//   (renovados sozinhos pelo app).
// - Depois do último horário criado, as datas da série contam como reservadas: ninguém
//   marca por cima (agenda interna e link público; a mesma regra está no banco em
//   supabase/sql/fixed_client_reservation.sql).
// Dentro do período já criado vale o agendamento real: cancelar uma data libera aquela data.

const RESERVATION_FREQUENCIES = new Set(['weekly', 'biweekly', 'triweekly', 'monthly'])
const timeToMinutes = (t) => {
  const [h, m] = String(t || '0:0').split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}
const durationOf = (a) => (Number(a?.durationMinutes) > 0 ? Number(a.durationMinutes) : 60)
const overlaps = (date, time, dur, other) => {
  if (date !== other.date) return false
  const s1 = timeToMinutes(time)
  const s2 = timeToMinutes(other.time)
  return s1 < s2 + durationOf(other) && s2 < s1 + dur
}
const freesSlot = (a) => a.status === 'cancelled' || a.status === 'no_show'
const byStart = (a, b) => (a.date + a.time).localeCompare(b.date + b.time)
const ymdToUtcDays = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / 86400000)
}
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** k-ésima data da série contada a partir de `anchor` (k = 1 é a próxima). */
export const recurrenceDateAfter = (anchor, frequency, k) => {
  const freq = normalizeRecurringFrequency(frequency)
  if (freq === 'weekly') return shiftYmdByDays(anchor, 7 * k)
  if (freq === 'biweekly') return shiftYmdByDays(anchor, 14 * k)
  if (freq === 'triweekly') return shiftYmdByDays(anchor, 21 * k)
  return shiftYmdByMonths(anchor, k)
}

/** `date` cai na série que começa em `anchor`? (mesma conta do banco) */
export const isRecurrenceDate = (anchor, frequency, date) => {
  if (!anchor || !date || date <= anchor) return false
  const freq = normalizeRecurringFrequency(frequency)
  const diff = ymdToUtcDays(date) - ymdToUtcDays(anchor)
  if (freq === 'weekly') return diff % 7 === 0
  if (freq === 'biweekly') return diff % 14 === 0
  if (freq === 'triweekly') return diff % 21 === 0
  const [y, m, d] = date.split('-').map(Number)
  const anchorDay = Number(anchor.split('-')[2])
  return d === Math.min(anchorDay, daysInMonth(y, m))
}

/**
 * Por cliente fixo, a série mais recente (pelo último horário criado) e a regra dela.
 * Só entra quem continua marcado como fixo no cadastro.
 */
export const fixedClientSeries = ({ clients = [], appointments = [] }) => {
  const fixedClients = new Map(clients.filter((c) => c?.isFixed).map((c) => [c.id, c]))
  if (fixedClients.size === 0) return []

  const seriesById = new Map()
  appointments.forEach((a) => {
    if (!a?.recurrenceId || a.blocked || !fixedClients.has(a.clientId)) return
    if (!seriesById.has(a.recurrenceId)) seriesById.set(a.recurrenceId, [])
    seriesById.get(a.recurrenceId).push(a)
  })

  const latestByClient = new Map()
  seriesById.forEach((items, recurrenceId) => {
    items.sort(byStart)
    const last = items[items.length - 1]
    const current = latestByClient.get(last.clientId)
    if (!current || byStart(current.last, last) < 0) latestByClient.set(last.clientId, { recurrenceId, items, last })
  })

  return [...latestByClient.values()].map(({ recurrenceId, items, last }) => {
    const client = fixedClients.get(last.clientId)
    const frequency = RESERVATION_FREQUENCIES.has(client.fixedFrequency)
      ? client.fixedFrequency
      : normalizeRecurringFrequency(last.recurrenceFrequency)
    // Modelo: o último horário que não foi cancelado (serviço e valor mais atuais).
    const template = [...items].reverse().find((a) => !freesSlot(a)) || last
    return {
      client,
      recurrenceId,
      items,
      frequency,
      anchor: last.date,
      time: client.fixedTime || last.time,
      durationMinutes: durationOf(last),
      template,
    }
  })
}

/** Reservas de clientes fixos numa data (datas depois do último horário criado da série). */
export const fixedReservationsOn = (date, { clients, appointments, series } = {}) =>
  (series || fixedClientSeries({ clients, appointments }))
    .filter((s) => isRecurrenceDate(s.anchor, s.frequency, date))
    .map((s) => ({
      clientId: s.client.id,
      clientName: s.client.name || '',
      date,
      time: s.time,
      durationMinutes: s.durationMinutes,
    }))

/**
 * Reserva de cliente fixo que bate com este horário (ignora o próprio cliente).
 * Bloqueios da profissional não disputam o horário.
 */
export const findFixedReservationConflict = ({ date, time, durationMinutes, clientId, blocked }, data) => {
  if (blocked || !date || !time) return null
  const dur = Number(durationMinutes) > 0 ? Number(durationMinutes) : 60
  return fixedReservationsOn(date, data).find((r) => r.clientId !== clientId && overlaps(date, time, dur, r)) || null
}

/**
 * Id estável por série + data: se dois aparelhos renovarem a mesma série ao mesmo tempo,
 * o segundo insert bate no id já existente e não duplica o horário.
 */
export const recurrenceOccurrenceId = (recurrenceId, ymd) => {
  const seed = `${recurrenceId}|${ymd}`
  const hash = (salt) => {
    let h1 = 0xdeadbeef ^ salt
    let h2 = 0x41c6ce57 ^ salt
    for (let i = 0; i < seed.length; i += 1) {
      const ch = seed.charCodeAt(i)
      h1 = Math.imul(h1 ^ ch, 2654435761)
      h2 = Math.imul(h2 ^ ch, 1597334677)
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
  }
  const hex = hash(1) + hash(2)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${'89ab'[parseInt(hex[16], 16) % 4]}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Horários que faltam criar para cada cliente fixo ter `occurrences` atendimentos futuros.
 * Função pura: não grava nada. Datas que já passaram não são criadas; datas com
 * conflito são puladas (a reserva continua valendo nelas).
 */
export const planFixedSeriesTopUp = ({
  clients = [],
  appointments = [],
  today,
  occurrences = FIXED_CLIENT_FUTURE_OCCURRENCES,
}) => {
  const occupied = appointments.filter((a) => a && !freesSlot(a))
  const toCreate = []

  fixedClientSeries({ clients, appointments }).forEach((s) => {
    const { client, recurrenceId, items, frequency, anchor, time, durationMinutes: dur, template } = s
    let futureCount = items.filter((a) => a.date >= today).length
    let k = 0

    while (futureCount < occurrences && k < 2000) {
      k += 1
      const date = recurrenceDateAfter(anchor, frequency, k)
      if (date < today) continue
      futureCount += 1
      if (occupied.some((a) => overlaps(date, time, dur, a))) continue
      const appt = {
        clientId: client.id,
        serviceId: template.serviceId,
        date,
        time,
        value: template.value,
        notes: template.notes || '',
        blocked: false,
        durationMinutes: dur,
        reminderEnabled: !!template.reminderEnabled,
        reminderMinutesBefore: template.reminderMinutesBefore,
        depositAmount: template.depositAmount ?? null,
        id: recurrenceOccurrenceId(recurrenceId, date),
        status: 'pending',
        recurrenceId,
        recurrenceFrequency: frequency,
      }
      occupied.push(appt)
      toCreate.push(appt)
    }
  })

  return toCreate.sort(byStart)
}
