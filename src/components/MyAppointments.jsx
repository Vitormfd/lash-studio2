import { useState } from 'react'
import { getClient } from '../lib/supabase'
import { Btn, Field, Inp } from './UI'
import { formatDurationLabel } from '../lib/utils'
import { maskPhoneBr, normalizePhoneDigits } from '../lib/phone'

const REASONS = {
  invalid_phone: 'Informe seu telefone com DDD.',
  invalid_name: 'Informe seu nome.',
  not_found: 'Não encontramos um cadastro com esse nome e telefone. Use os mesmos dados do agendamento ou fale com quem te atende.',
}

const dateLabel = (ymd) => {
  const label = new Date(`${ymd}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
  return label.charAt(0).toUpperCase() + label.slice(1)
}

/** Link de agendamento: a cliente vê o dia e a hora dos próximos horários dela. */
const MyAppointments = ({ professionalId, initialName = '', initialPhone = '', onBack }) => {
  const [name, setName] = useState(initialName)
  const [phone, setPhone] = useState(initialPhone)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [items, setItems] = useState(null)

  const search = async (e) => {
    e.preventDefault()
    if (loading) return
    if (name.trim().length < 2) { setErrorMsg(REASONS.invalid_name); return }
    if (normalizePhoneDigits(phone).length < 10) { setErrorMsg(REASONS.invalid_phone); return }
    setLoading(true)
    setErrorMsg('')
    try {
      const { data, error } = await getClient().rpc('get_public_my_appointments', {
        p_professional_id: professionalId,
        p_phone: phone,
        p_name: name.trim(),
      })
      if (error) throw error
      if (!data?.ok && REASONS[data?.reason]) { setErrorMsg(REASONS[data.reason]); return }
      if (!data?.ok) throw new Error('lookup_error')
      setItems(data.appointments || [])
    } catch {
      setErrorMsg('Não foi possível buscar seus horários agora. Tente novamente em instantes.')
    } finally {
      setLoading(false)
    }
  }

  if (items) {
    return (
      <div style={{ display: 'grid', gap: 12 }}>
        {items.length === 0 ? (
          <p style={{ fontSize: 14, color: 'var(--text-mid)', lineHeight: 1.6 }}>Você não tem nenhum horário marcado a partir de hoje.</p>
        ) : items.map((a) => (
          <div key={a.id} style={{ border: '1px solid var(--rose-light)', background: 'var(--nude-light)', borderRadius: 12, padding: 14 }}>
            <p className="serif" style={{ fontSize: 19, fontWeight: 600, color: 'var(--text)', margin: 0 }}>{dateLabel(a.date)}</p>
            <p style={{ fontSize: 17, fontWeight: 700, color: 'var(--rose-dark)', margin: '2px 0 6px' }}>às {a.time}</p>
            <p style={{ fontSize: 13, color: 'var(--text-mid)', margin: 0 }}>
              {[a.service_name, formatDurationLabel(a.duration_minutes)].filter(Boolean).join(' · ')}
            </p>
          </div>
        ))}
        <p style={{ fontSize: 12, color: 'var(--text-light)', margin: 0 }}>Para remarcar ou cancelar, fale com quem te atende.</p>
        <div><Btn variant="ghost" onClick={onBack}>Voltar ao agendamento</Btn></div>
      </div>
    )
  }

  return (
    <form onSubmit={search} noValidate>
      <p style={{ fontSize: 13, color: 'var(--text-light)', marginBottom: 14 }}>
        Digite o nome e o telefone que você usou para agendar.
      </p>
      {errorMsg && (
        <div role="alert" style={{ marginBottom: 12, border: '1px solid #FECACA', background: '#FEF2F2', color: '#991B1B', borderRadius: 10, padding: '10px 12px', fontSize: 13 }}>
          {errorMsg}
        </div>
      )}
      <Field label="Nome">
        <Inp value={name} onChange={(e) => setName(e.target.value)} placeholder="Digite seu nome" aria-label="Nome" autoComplete="name" />
      </Field>
      <Field label="Telefone">
        <Inp value={phone} onChange={(e) => setPhone(maskPhoneBr(e.target.value))} placeholder="(00) 00000-0000" aria-label="Telefone" inputMode="tel" autoComplete="tel-national" />
      </Field>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <Btn variant="ghost" onClick={onBack}>Voltar</Btn>
        <Btn type="submit" loading={loading}>Ver meu horário</Btn>
      </div>
    </form>
  )
}

export default MyAppointments
