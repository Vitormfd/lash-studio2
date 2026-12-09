import { describe, expect, it } from 'vitest'
import { findFixedReservationConflict, isRecurrenceDate, planFixedSeriesTopUp, recurrenceDateAfter, recurrenceOccurrenceId } from '../src/lib/recurringClients'

const client = { id: 'c1', isFixed: true, fixedFrequency: 'weekly' }
const appt = (date, extra = {}) => ({
  id: `a-${date}`,
  clientId: 'c1',
  serviceId: 's1',
  date,
  time: '10:00',
  durationMinutes: 60,
  value: 50,
  status: 'pending',
  recurrenceId: 'r1',
  recurrenceFrequency: 'weekly',
  ...extra,
})

describe('renovação do cliente fixo', () => {
  it('série que acabou volta a ter 5 horários futuros (sem criar datas passadas)', () => {
    const appointments = ['2026-10-01', '2026-10-08', '2026-10-15', '2026-10-22', '2026-10-29', '2026-11-05']
      .map((d) => appt(d, { status: 'done' }))
    const planned = planFixedSeriesTopUp({ clients: [client], appointments, today: '2026-12-09' })
    expect(planned.map((a) => a.date)).toEqual(['2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31', '2027-01-07'])
    expect(planned.every((a) => a.status === 'pending' && a.recurrenceId === 'r1' && a.time === '10:00')).toBe(true)
  })

  it('completa só o que falta para 5 futuros', () => {
    const appointments = ['2026-12-03', '2026-12-10', '2026-12-17'].map((d) => appt(d))
    const planned = planFixedSeriesTopUp({ clients: [client], appointments, today: '2026-12-09' })
    expect(planned.map((a) => a.date)).toEqual(['2026-12-24', '2026-12-31', '2027-01-07'])
  })

  it('não cria nada quando já há 5 futuros', () => {
    const appointments = ['2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31', '2027-01-07'].map((d) => appt(d))
    expect(planFixedSeriesTopUp({ clients: [client], appointments, today: '2026-12-09' })).toEqual([])
  })

  it('cliente que deixou de ser fixo não é renovado', () => {
    const appointments = [appt('2026-11-05')]
    const planned = planFixedSeriesTopUp({ clients: [{ ...client, isFixed: false }], appointments, today: '2026-12-09' })
    expect(planned).toEqual([])
  })

  it('pula data com conflito e não recria data cancelada', () => {
    const appointments = [
      appt('2026-12-10'),
      appt('2026-12-17', { status: 'cancelled' }),
      { id: 'other', clientId: 'c2', date: '2026-12-24', time: '10:30', durationMinutes: 60, status: 'pending' },
    ]
    const planned = planFixedSeriesTopUp({ clients: [client], appointments, today: '2026-12-09' })
    expect(planned.map((a) => a.date)).toEqual(['2026-12-31', '2027-01-07'])
  })

  it('usa a frequência atual do cadastro e ids estáveis', () => {
    const appointments = [appt('2026-12-10')]
    const planned = planFixedSeriesTopUp({ clients: [{ ...client, fixedFrequency: 'biweekly' }], appointments, today: '2026-12-09', occurrences: 2 })
    expect(planned.map((a) => a.date)).toEqual(['2026-12-24'])
    expect(planned[0].id).toBe(recurrenceOccurrenceId('r1', '2026-12-24'))
    expect(planned[0].id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('reserva permanente do cliente fixo', () => {
  // 5 horários criados (até 07/01); depois disso o horário continua reservado.
  const created = ['2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31', '2027-01-07'].map((d) => appt(d))
  const data = { clients: [{ ...client, name: 'João', fixedTime: '10:00' }], appointments: created }

  it('semana 6 e um ano depois continuam reservados para o fixo', () => {
    expect(findFixedReservationConflict({ date: '2027-01-14', time: '10:00', durationMinutes: 60, clientId: 'c2' }, data)?.clientName).toBe('João')
    expect(findFixedReservationConflict({ date: '2027-12-09', time: '10:30', durationMinutes: 30, clientId: 'c2' }, data)).not.toBeNull()
  })

  it('outros dias e horários ficam livres; o próprio cliente e bloqueios passam', () => {
    expect(findFixedReservationConflict({ date: '2027-01-15', time: '10:00', clientId: 'c2' }, data)).toBeNull()
    expect(findFixedReservationConflict({ date: '2027-01-14', time: '11:00', clientId: 'c2' }, data)).toBeNull()
    expect(findFixedReservationConflict({ date: '2027-01-14', time: '10:00', clientId: 'c1' }, data)).toBeNull()
    expect(findFixedReservationConflict({ date: '2027-01-14', time: '10:00', blocked: true }, data)).toBeNull()
  })

  it('dentro do período criado vale o agendamento real (cancelar libera a data)', () => {
    expect(findFixedReservationConflict({ date: '2026-12-17', time: '10:00', clientId: 'c2' }, data)).toBeNull()
  })

  it('desmarcou o cliente fixo: a reserva acaba', () => {
    const off = { ...data, clients: [{ ...client, isFixed: false }] }
    expect(findFixedReservationConflict({ date: '2027-01-14', time: '10:00', clientId: 'c2' }, off)).toBeNull()
  })

  it('mensal no dia 31 reserva o último dia dos meses curtos', () => {
    expect(isRecurrenceDate('2027-01-31', 'monthly', '2027-02-28')).toBe(true)
    expect(isRecurrenceDate('2027-01-31', 'monthly', '2027-04-30')).toBe(true)
    expect(isRecurrenceDate('2027-01-31', 'monthly', '2027-03-31')).toBe(true)
    expect(isRecurrenceDate('2027-01-31', 'monthly', '2027-03-30')).toBe(false)
    expect(recurrenceDateAfter('2027-01-31', 'monthly', 3)).toBe('2027-04-30')
  })
})
