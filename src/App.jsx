import { useState, useEffect, useCallback, useRef, Suspense } from 'react'
import { initSupabase, DB, uid, getClient, writeErrorMessage, clearUserCache, local } from './lib/supabase'
import { bookingLinkFor } from './lib/extras'
import { lazyPage } from './lib/lazyPage'
import { AUTH } from './lib/auth'
import { apptDurationMin, apptIntervalsOverlap } from './lib/utils'
import { toLocalYmd } from './lib/dashboardStats'
import { progressPushBody } from './lib/dayMessages'
import { useLocalReminders } from './hooks/useLocalReminders'
import { applyTheme, getDefaultThemeId, getSavedThemeId, hasSavedTheme, saveAndApplyTheme } from './lib/theme'
import { useToast } from './hooks/useToast'
import { CHECKOUT_URL, PLAN_PRICE_BRL, openCheckout, openPixCheckout } from './lib/billing'
import { trackPixelEvent } from './lib/facebookPixel'
import { AccessProvider, canUserEdit as canUserEditByLevel, defaultAccessProfile, effectiveAccessLevel, fetchUserAccessProfile, isTrialExpired, trialDaysLeft } from './lib/access'
import { APP_NAME, DEFAULT_PROFESSIONAL_TYPE } from './lib/domain'
import { ensureServiceCompatibility } from './lib/serviceCompatibility'
import { FIXED_CLIENT_FUTURE_OCCURRENCES, findFixedReservationConflict, fixedClientSeries, planFixedSeriesTopUp, recurrenceDateAfter } from './lib/recurringClients'
import { freesSlot } from './lib/appointmentStatus'

import Sidebar from './components/Sidebar'
import BottomNav from './components/BottomNav'
import Topbar from './components/Topbar'
import Modal from './components/Modal'
import Icon from './components/Icon'
import Toast from './components/Toast'
import AppointmentForm from './components/AppointmentForm'
import { Spinner } from './components/UI'
import DashboardSkeleton from './components/DashboardSkeleton'
import PaywallModal from './components/PaywallModal'

import AuthScreen from './pages/AuthScreen'
import Dashboard from './pages/Dashboard'
import Agenda from './pages/Agenda'
import Clients from './pages/Clients'
import OperatorSelect from './pages/OperatorSelect'
import {
  OperatorContext,
  saveOperatorSession,
  loadOperatorSession,
  clearOperatorSession,
  touchOperatorActivity,
  isOperatorSessionExpired,
  getAccountOwner,
  notificationsForOperator,
  pickMemberColor,
} from './lib/operator'
import { getExistingPushSubscription } from './lib/pushClient'
import { LASH_SIMULATOR_PAGE, LASH_SIMULATOR_TITLE, canUseLashSimulator } from './features/lashSimulator/access'

// Carregado sob demanda: o motor de visão computacional só baixa quando a página abre.
const LashSimulatorPage = lazyPage(() => import('./features/lashSimulator/LashSimulatorPage'))
// Telas menos usadas e as páginas públicas carregam sob demanda: o app abre mais rápido.
const Services = lazyPage(() => import('./pages/Services'))
const Inventory = lazyPage(() => import('./pages/Inventory'))
const Finance = lazyPage(() => import('./pages/Finance'))
const Reports = lazyPage(() => import('./pages/Reports'))
const Settings = lazyPage(() => import('./pages/Settings'))
const LoyaltyScanner = lazyPage(() => import('./pages/LoyaltyScanner'))
const ActivityLog = lazyPage(() => import('./pages/ActivityLog'))
const PublicBooking = lazyPage(() => import('./pages/PublicBooking'))
const PublicLoyalty = lazyPage(() => import('./pages/PublicLoyalty'))

const SUPABASE_URL = 'https://mbxfswxjrdikdyzpukmw.supabase.co'
const SUPABASE_KEY = 'sb_publishable_X8Pu3A3o_MfOKR0octLAyw_p_SzMKO3'

const NAV_TITLES = {
  dashboard: 'Dashboard',
  agenda: 'Agenda',
  clients: 'Clientes',
  loyalty: 'Fidelidade',
  services: 'Serviços',
  inventory: 'Estoque',
  finance: 'Financeiro',
  reports: 'Relatórios',
  activity: 'Histórico',
  settings: 'Configurações',
  [LASH_SIMULATOR_PAGE]: LASH_SIMULATOR_TITLE,
}

const DEMO_ALLOWED_PAGES = ['dashboard', 'agenda', 'clients', 'loyalty', 'services', 'inventory', 'finance', 'reports', 'activity', 'settings', LASH_SIMULATOR_PAGE]

const BARBER_STARTER_SERVICES = [
  { name: 'Corte', price: 50, color: '#3E6B8A', durationMinutes: 30 },
  { name: 'Degradê', price: 55, color: '#2F4A6D', durationMinutes: 40 },
  { name: 'Barba', price: 35, color: '#8A5A2B', durationMinutes: 30 },
  { name: 'Corte + Barba', price: 80, color: '#D89A3C', durationMinutes: 60 },
  { name: 'Sobrancelha', price: 15, color: '#5F6B73', durationMinutes: 15 },
  { name: 'Pigmentação', price: 40, color: '#3A3A3A', durationMinutes: 30 },
]

// Conta nova já começa com os serviços da área (preços sugeridos), para conseguir agendar na hora
const STARTER_SERVICES_BY_TYPE = {
  barbeiro: BARBER_STARTER_SERVICES,
  lash: [
    { name: 'Volume brasileiro', price: 160, color: '#C17B82', durationMinutes: 120 },
    { name: 'Fio a fio', price: 130, color: '#9B8FB8', durationMinutes: 120 },
    { name: 'Manutenção', price: 90, color: '#7BAF9A', durationMinutes: 60 },
    { name: 'Lash lifting', price: 120, color: '#D89A3C', durationMinutes: 60 },
  ],
  nail: [
    { name: 'Alongamento em gel', price: 170, color: '#C17B82', durationMinutes: 150 },
    { name: 'Blindagem', price: 110, color: '#9B8FB8', durationMinutes: 90 },
    { name: 'Manutenção', price: 95, color: '#7BAF9A', durationMinutes: 90 },
    { name: 'Esmaltação em gel', price: 70, color: '#D89A3C', durationMinutes: 60 },
  ],
  sobrancelha: [
    { name: 'Design de sobrancelha', price: 70, color: '#C17B82', durationMinutes: 45 },
    { name: 'Henna', price: 55, color: '#9B8FB8', durationMinutes: 45 },
    { name: 'Brow lamination', price: 130, color: '#7BAF9A', durationMinutes: 60 },
  ],
  estetica: [
    { name: 'Limpeza de pele', price: 150, color: '#C17B82', durationMinutes: 90 },
    { name: 'Hidratação facial', price: 120, color: '#9B8FB8', durationMinutes: 60 },
    { name: 'Sessão de manutenção', price: 95, color: '#7BAF9A', durationMinutes: 60 },
  ],
}

const WHATS_NEW_ID = 'novidades-confirmacao-faltas-extras'

const RECOVERY_SESSION_KEY = 'lash-password-recovery'
const PASSWORD_RESET_PATH = '/reset-password'
const BOOKING_PATH_PREFIX = '/booking/'
const SHORT_BOOKING_PATH_PREFIX = '/agendar/'
const LOYALTY_PATH_PREFIX = '/fidelidade/'

const isBookingPath = () => {
  if (typeof window === 'undefined') return false
  const path = window.location.pathname || ''
  return path === '/booking' || path.startsWith(BOOKING_PATH_PREFIX) || path.startsWith(SHORT_BOOKING_PATH_PREFIX)
}

const getBookingProfessionalIdFromPath = () => {
  if (typeof window === 'undefined') return ''
  const path = window.location.pathname || ''
  const prefix = [BOOKING_PATH_PREFIX, SHORT_BOOKING_PATH_PREFIX].find((p) => path.startsWith(p))
  if (!prefix) return ''
  const id = decodeURIComponent(path.slice(prefix.length)).split('/')[0]
  return id || ''
}

const isLoyaltyPath = () => {
  if (typeof window === 'undefined') return false
  const path = window.location.pathname || ''
  return path === '/fidelidade' || path.startsWith(LOYALTY_PATH_PREFIX)
}

const getLoyaltyProfessionalIdFromPath = () => {
  if (typeof window === 'undefined') return ''
  const path = window.location.pathname || ''
  if (!path.startsWith(LOYALTY_PATH_PREFIX)) return ''
  const id = decodeURIComponent(path.slice(LOYALTY_PATH_PREFIX.length)).split('/')[0]
  return id || ''
}

const isPasswordResetPath = () => {
  if (typeof window === 'undefined') return false
  return window.location.pathname === PASSWORD_RESET_PATH
}

const hasRecoveryParams = () => {
  if (typeof window === 'undefined') return false
  const hashParams = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''))
  const searchParams = new URLSearchParams(window.location.search)
  return hashParams.get('type') === 'recovery' || searchParams.get('type') === 'recovery'
}

const isRecoveryFlowActive = () => {
  if (isPasswordResetPath() || hasRecoveryParams()) return true
  try {
    return sessionStorage.getItem(RECOVERY_SESSION_KEY) === '1'
  } catch {
    return false
  }
}

const setRecoveryFlowActive = (active) => {
  try {
    if (active) sessionStorage.setItem(RECOVERY_SESSION_KEY, '1')
    else sessionStorage.removeItem(RECOVERY_SESSION_KEY)
  } catch {}
}

const clearRecoveryUrl = () => {
  if (typeof window === 'undefined') return
  const params = new URLSearchParams(window.location.search)
  params.delete('type')
  const nextSearch = params.toString()
  window.history.replaceState({}, document.title, `${isPasswordResetPath() ? '/' : window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`)
}

// ─── APP MAIN (autenticado) ───────────────────────────────────────────────────
const AppMain = ({ session, onLogout }) => {
  const userId = session.userId
  const isDemo = !!session?.isDemo
  const [page, setPage] = useState('dashboard')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [newApptModal, setNewApptModal] = useState(false)
  const [newApptInitial, setNewApptInitial] = useState(null)
  const [editAppt, setEditAppt] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  const [clients, setClients] = useState([])
  const [services, setServices] = useState([])
  const [appointments, setAppointments] = useState([])
  const [inventoryItems, setInventoryItems] = useState([])
  const [inventoryMovements, setInventoryMovements] = useState([])
  const [cashExpenses, setCashExpenses] = useState([])
  const [config, setConfigState] = useState({ avgCost: 12.35, salaryPercentage: 50, stateUf: '', city: '', workHours: null, whatsappReminderTemplate: '', whatsappAutoTemplate: '', whatsappAutoEnabled: false, whatsappAutoHoursBefore: 24, whatsappConfirmByReply: true, whatsappMaintenanceEnabled: false, whatsappMaintenanceTemplate: '', themeId: '', businessWhatsapp: '', bookingConfirmTemplate: '' })
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true)
  const [swUpdateReady, setSwUpdateReady] = useState(false)
  const [pwaOnboardingOpen, setPwaOnboardingOpen] = useState(false)
  const [pwaCanInstall, setPwaCanInstall] = useState(false)
  const [isIosDevice, setIsIosDevice] = useState(false)
  const [pwaGateChecked, setPwaGateChecked] = useState(false)
  const [whatsNewOpen, setWhatsNewOpen] = useState(false)
  const [clientsInitialView, setClientsInitialView] = useState('all')
  const [clientsAutoNew, setClientsAutoNew] = useState(false)
  const [accessProfile, setAccessProfile] = useState(defaultAccessProfile)
  const [accessProfileLoaded, setAccessProfileLoaded] = useState(false)
  const [paywallOpen, setPaywallOpen] = useState(false)
  const [paywallHint, setPaywallHint] = useState('')
  // Último Pix pago (access_until), para saber se o acesso atual veio de Pix.
  const [lastPixUntil, setLastPixUntil] = useState(null)
  const [teamMembers, setTeamMembers] = useState([])
  const [activeOperator, setActiveOperator] = useState(null)
  const [operatorGateOpen, setOperatorGateOpen] = useState(false)
  const [notifications, setNotifications] = useState([])
  const [inboxOpen, setInboxOpen] = useState(false)
  const [agendaFocus, setAgendaFocus] = useState(null)
  const [settingsTab, setSettingsTab] = useState('agenda')

  const professionalType = (session.isDemo ? session.professionalType : accessProfile.professionalType) || session.professionalType || DEFAULT_PROFESSIONAL_TYPE
  const isBarber = professionalType === 'barbeiro'
  // Só libera depois de ler o perfil real (o perfil padrão em memória é 'lash').
  const lashSimulatorEnabled = canUseLashSimulator(professionalType) && (isDemo || accessProfileLoaded)

  const { toasts, addToast, removeToast } = useToast()
  const [notifGate, setNotifGate] = useState(0)

  // Na demonstração dá para testar tudo: as gravações ficam só neste navegador (DB usa o id local).
  const canUserEdit = isDemo ? true : canUserEditByLevel(effectiveAccessLevel(accessProfile))
  const trialDays = canUserEdit && !isDemo ? trialDaysLeft(accessProfile) : null
  const trialExpired = isTrialExpired(accessProfile)
  // Conta real (não a demonstração) cujo teste ou assinatura acabou: mostra o caminho para assinar.
  const accessEnded = !isDemo && accessProfileLoaded && !canUserEdit
  // O acesso atual (ou o último) veio de Pix: o vencimento do perfil é o do último Pix.
  const accessFromPix = !!lastPixUntil && !!accessProfile.subscriptionExpiresAt
    && Math.abs(new Date(lastPixUntil).getTime() - new Date(accessProfile.subscriptionExpiresAt).getTime()) < 60000
  const pixDaysLeft = accessFromPix && canUserEdit
    ? Math.max(0, Math.ceil((new Date(accessProfile.subscriptionExpiresAt).getTime() - Date.now()) / 86400000))
    : null
  const pixExpired = accessFromPix && accessEnded

  const openPaywall = useCallback((hint = '') => {
    setPaywallHint(hint)
    setPaywallOpen(true)
  }, [])

  useEffect(() => {
    if (isDemo || !accessProfileLoaded) return undefined
    const sb = getClient()
    if (!sb) return undefined
    let alive = true
    sb.from('pix_payments')
      .select('access_until')
      .eq('user_id', userId)
      .order('paid_at', { ascending: false })
      .limit(1)
      .then(({ data, error }) => {
        if (alive && !error) setLastPixUntil(data?.[0]?.access_until || null)
      })
    return () => { alive = false }
  }, [userId, isDemo, accessProfileLoaded, accessProfile.subscriptionExpiresAt])

  // Teste ou acesso via Pix acabou: abre a tela de assinatura uma vez por sessão, sem esperar a pessoa tentar editar.
  useEffect(() => {
    if (!(trialExpired || pixExpired) || !accessEnded) return
    const key = `paywall_trial_end_${userId}`
    try {
      if (window.sessionStorage.getItem(key)) return
      window.sessionStorage.setItem(key, '1')
    } catch {
      // Sem sessionStorage: abre mesmo assim.
    }
    openPaywall('')
  }, [trialExpired, pixExpired, accessEnded, userId, openPaywall])

  const handleUpgrade = useCallback(async () => {
    try {
      await openCheckout({ userId, email: session?.email })
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : 'Não foi possível abrir o checkout agora.'
      addToast(message, 'error')
    }
  }, [userId, session?.email, addToast])

  const handlePixCheckout = useCallback(async () => {
    try {
      await openPixCheckout({ userId, email: session?.email })
    } catch (error) {
      addToast(error instanceof Error ? error.message : 'Não foi possível abrir o Pix agora.', 'error')
    }
  }, [userId, session?.email, addToast])

  const guardRestrictedWrite = useCallback((hint) => {
    if (canUserEdit) return false
    addToast(hint || 'Desbloqueie para continuar.', 'warning')
    openPaywall(hint)
    return true
  }, [canUserEdit, addToast, openPaywall])

  const refreshTeamMembers = useCallback(async () => {
    const members = await DB.getTeamMembers(userId)
    setTeamMembers(members)
    return members
  }, [userId])

  const handleOperatorSelected = useCallback((member) => {
    const operator = { id: member.id, name: member.name, color: member.color || null }
    saveOperatorSession(userId, operator)
    setActiveOperator(operator)
    setOperatorGateOpen(false)
    getExistingPushSubscription()
      .then((sub) => {
        if (!sub) return
        return DB.bindPushSubscriptionToOperator(userId, sub, operator.id)
      })
      .catch(() => {})
  }, [userId])

  const requestOperatorSwitch = useCallback(() => {
    clearOperatorSession(userId)
    setActiveOperator(null)
    setOperatorGateOpen(true)
  }, [userId])

  const resolveOperatorGate = useCallback((members) => {
    const activeMembers = members.filter((m) => m.active !== false)
    if (activeMembers.length === 0) {
      setOperatorGateOpen(true)
      return
    }
    const stored = loadOperatorSession(userId)
    if (!stored || isOperatorSessionExpired(userId)) {
      clearOperatorSession(userId)
      setActiveOperator(null)
      setOperatorGateOpen(true)
      return
    }
    const stillExists = activeMembers.some((m) => m.id === stored.id)
    if (!stillExists) {
      clearOperatorSession(userId)
      setActiveOperator(null)
      setOperatorGateOpen(true)
      return
    }
    setActiveOperator(stored)
    setOperatorGateOpen(false)
  }, [userId])

  useEffect(() => {
    if (!isDemo) return
    if (DEMO_ALLOWED_PAGES.includes(page)) return
    setPage('dashboard')
  }, [isDemo, page])

  useEffect(() => {
    if (page !== LASH_SIMULATOR_PAGE || lashSimulatorEnabled) return
    if (!isDemo && !accessProfileLoaded) return
    setPage('dashboard')
  }, [page, lashSimulatorEnabled, isDemo, accessProfileLoaded])

  useEffect(() => {
    const bump = () => setNotifGate((g) => g + 1)
    window.addEventListener('lash-notification-settings-changed', bump)
    return () => window.removeEventListener('lash-notification-settings-changed', bump)
  }, [])

  useEffect(() => {
    if (!userId || operatorGateOpen) return undefined

    const markActivity = () => touchOperatorActivity(userId)
    const events = ['pointerdown', 'keydown', 'touchstart', 'scroll']
    events.forEach((eventName) => window.addEventListener(eventName, markActivity, { passive: true }))

    const timer = window.setInterval(() => {
      if (isOperatorSessionExpired(userId)) requestOperatorSwitch()
    }, 60_000)

    return () => {
      events.forEach((eventName) => window.removeEventListener(eventName, markActivity))
      window.clearInterval(timer)
    }
  }, [userId, operatorGateOpen, requestOperatorSwitch])

  const localNotifEnabled =
    typeof Notification !== 'undefined' && Notification.permission === 'granted'

  useLocalReminders({
    appointments,
    enabled: localNotifEnabled,
    reminderMinutesBefore: 60,
    permissionVersion: notifGate,
    professionalType,
  })

  useEffect(() => {
    const onUp = () => setOnline(true)
    const onDown = () => setOnline(false)
    const onSwUpdate = () => setSwUpdateReady(true)
    window.addEventListener('online', onUp)
    window.addEventListener('offline', onDown)
    window.addEventListener('lash-pwa-update-ready', onSwUpdate)
    return () => {
      window.removeEventListener('online', onUp)
      window.removeEventListener('offline', onDown)
      window.removeEventListener('lash-pwa-update-ready', onSwUpdate)
    }
  }, [])

  // Conta nova não recebe popups logo de cara: o convite para instalar espera o primeiro agendamento
  const hasRealAppointment = appointments.some((a) => !a.blocked)
  const pwaShownThisSession = useRef(false)

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    if (loading || !hasRealAppointment) return undefined
    // Na demonstração não tem convite para instalar: o foco é testar e criar a conta.
    if (isDemo) { setPwaGateChecked(true); return undefined }

    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      window.navigator?.standalone === true
    if (isStandalone) { setPwaGateChecked(true); return undefined }

    const storageKey = `lash-pwa-onboarding-seen:${userId}`
    let seen = false
    try {
      seen = localStorage.getItem(storageKey) === '1'
    } catch {}
    if (seen) { setPwaGateChecked(true); return undefined }

    const ua = window.navigator?.userAgent || ''
    const ios = /iPhone|iPad|iPod/i.test(ua)
    setIsIosDevice(ios)
    setPwaCanInstall(!!window.__lashPwa?.getInstallPrompt?.())
    pwaShownThisSession.current = true
    setPwaOnboardingOpen(true)
    setPwaGateChecked(true)

    const handleInstallReady = () => setPwaCanInstall(true)
    window.addEventListener('lash-pwa-install-ready', handleInstallReady)

    return () => {
      window.removeEventListener('lash-pwa-install-ready', handleInstallReady)
    }
  }, [userId, loading, hasRealAppointment, isDemo])

  useEffect(() => {
    if (loading) return
    const storageKey = `lash-whats-new-seen:${WHATS_NEW_ID}:${userId}`
    // Quem ainda não agendou nada não precisa de aviso de novidade
    if (!hasRealAppointment) {
      try { localStorage.setItem(storageKey, '1') } catch {}
      return
    }
    if (!pwaGateChecked || pwaOnboardingOpen) return
    // Um aviso por vez: se o convite para instalar apareceu agora, a novidade fica para a próxima abertura.
    if (pwaShownThisSession.current || isDemo) return
    let seen = false
    try {
      seen = localStorage.getItem(storageKey) === '1'
    } catch {}
    if (seen) return
    setWhatsNewOpen(true)
  }, [loading, hasRealAppointment, pwaGateChecked, pwaOnboardingOpen, userId, isDemo])

  // O atalho do popup abre Clientes na aba Manutenção só uma vez
  useEffect(() => {
    if (page !== 'clients' && clientsInitialView !== 'all') setClientsInitialView('all')
    if (page !== 'clients' && clientsAutoNew) setClientsAutoNew(false)
  }, [page, clientsInitialView, clientsAutoNew])

  const dismissWhatsNew = useCallback(() => {
    try {
      localStorage.setItem(`lash-whats-new-seen:${WHATS_NEW_ID}:${userId}`, '1')
    } catch {}
    setWhatsNewOpen(false)
  }, [userId])

  const dismissPwaOnboarding = useCallback(() => {
    try {
      localStorage.setItem(`lash-pwa-onboarding-seen:${userId}`, '1')
    } catch {}
    setPwaOnboardingOpen(false)
  }, [userId])

  const installFromOnboarding = useCallback(async () => {
    const prompt = window.__lashPwa?.getInstallPrompt?.()
    if (!prompt) {
      setSettingsTab('conta'); setPage('settings')
      addToast('Abra Configurações para ver os passos de instalação.', 'info')
      dismissPwaOnboarding()
      return
    }

    prompt.prompt()
    const { outcome } = await prompt.userChoice
    window.__lashPwa?.clearInstallPrompt?.()
    setPwaCanInstall(false)

    if (outcome === 'accepted') {
      addToast('App instalado com sucesso!', 'success')
      dismissPwaOnboarding()
      return
    }

    addToast('Instalação cancelada. Você pode tentar novamente em Configurações.', 'warning')
  }, [addToast, dismissPwaOnboarding])

  const ownerCreationTried = useRef(false)
  const reloadData = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const [c, s, a, invItems, invMovs, expenses, cfg, members, notifRows] = await Promise.all([
        DB.getClients(userId),
        DB.getServices(userId),
        DB.getAppointments(userId),
        DB.getInventoryItems(userId),
        DB.getInventoryMovements(userId),
        DB.getCashExpenses(userId),
        DB.getConfig(userId),
        DB.getTeamMembers(userId),
        DB.getNotifications(userId),
      ])
      const compatibility = ensureServiceCompatibility({
        services: s,
        appointments: a,
        createId: uid,
      })
      setClients(c)
      setServices(compatibility.services)
      setAppointments(compatibility.appointments)
      setInventoryItems(invItems)
      setInventoryMovements(invMovs)
      setCashExpenses(expenses)
      setConfigState(cfg)
      if (cfg.themeId) {
        saveAndApplyTheme(userId, cfg.themeId)
      } else if (isBarber && !hasSavedTheme(userId)) {
        const barberTheme = saveAndApplyTheme(userId, getDefaultThemeId(true))
        if (!isDemo) DB.saveConfig(userId, { ...cfg, themeId: barberTheme }).catch(() => {})
      }
      setNotifications(notifRows)
      // Conta sem ninguém da equipe: cria a dona com o nome do cadastro, sem pedir PIN na primeira entrada
      let owner = null
      if (!members.some((m) => m.active !== false) && !ownerCreationTried.current) {
        ownerCreationTried.current = true
        try {
          owner = await DB.saveTeamMember(userId, {
            id: uid(),
            name: (session?.name || '').trim() || 'Eu',
            color: pickMemberColor(0),
            pinHash: null,
            active: true,
            _new: true,
          })
        } catch {}
      }
      if (owner) {
        setTeamMembers([owner])
        handleOperatorSelected(owner)
      } else {
        setTeamMembers(members)
        resolveOperatorGate(members)
      }

      if (compatibility.createdService || compatibility.patchedAppointments.length > 0) {
        Promise.resolve().then(async () => {
          try {
            if (compatibility.createdService) {
              await DB.saveService(userId, { ...compatibility.createdService, _new: true })
            }
            for (const appointment of compatibility.patchedAppointments) {
              await DB.saveAppointment(userId, appointment)
            }
          } catch {}
        })
      }
    } catch {
      setLoadError(true)
      addToast('Não foi possível carregar seus dados. Verifique a conexão e tente de novo.', 'error')
    } finally {
      setLoading(false)
    }
  }, [userId, addToast, isBarber, isDemo, session?.name, resolveOperatorGate, handleOperatorSelected])

  useEffect(() => {
    reloadData()
  }, [reloadData])

  // Serviços iniciais da área: espera o perfil real carregar (o padrão em memória é 'lash')
  const starterServicesTried = useRef(false)
  useEffect(() => {
    if (loading || loadError || starterServicesTried.current) return
    if (!isDemo && !accessProfileLoaded) return
    if (services.length > 0 || !canUserEdit) return
    starterServicesTried.current = true
    const starter = STARTER_SERVICES_BY_TYPE[professionalType] || STARTER_SERVICES_BY_TYPE[DEFAULT_PROFESSIONAL_TYPE]
    Promise.resolve().then(async () => {
      const created = []
      for (const svc of starter) {
        try {
          created.push(await DB.saveService(userId, { id: uid(), ...svc, _new: true }))
        } catch {}
      }
      if (created.length > 0) setServices((prev) => (prev.length > 0 ? prev : created))
    })
  }, [loading, loadError, isDemo, accessProfileLoaded, services.length, canUserEdit, professionalType, userId])

  const refreshNotifications = useCallback(async () => {
    const rows = await DB.getNotifications(userId)
    setNotifications(rows)
    return rows
  }, [userId])

  const silentReloadAgenda = useCallback(async () => {
    try {
      const [c, a] = await Promise.all([
        DB.getClients(userId),
        DB.getAppointments(userId),
      ])
      setClients(c)
      setAppointments(a)
    } catch {}
  }, [userId])

  const notifToastSeen = useRef(new Set())
  const notifSeeded = useRef(false)

  useEffect(() => {
    if (loading || notifSeeded.current) return
    notifications.forEach((n) => {
      if (n?.id) notifToastSeen.current.add(n.id)
    })
    notifSeeded.current = true
  }, [loading, notifications])

  useEffect(() => {
    if (isDemo) return undefined

    const onIncoming = async (row) => {
      const mine = !row?.operator_id || row.operator_id === activeOperator?.id
      if (mine && row?.id && !row.read_at && !notifToastSeen.current.has(row.id)) {
        notifToastSeen.current.add(row.id)
        addToast(row.body || row.title || 'Novo agendamento.', 'success')
      }
      await Promise.all([refreshNotifications(), silentReloadAgenda()])
    }

    const sb = getClient()
    const channel = sb
      ? sb
          .channel(`app_notifications:${userId}`)
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'app_notifications', filter: `user_id=eq.${userId}` },
            (payload) => { onIncoming(payload.new) },
          )
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'app_notifications', filter: `user_id=eq.${userId}` },
            () => { refreshNotifications() },
          )
          .on(
            'postgres_changes',
            { event: 'DELETE', schema: 'public', table: 'app_notifications', filter: `user_id=eq.${userId}` },
            () => { refreshNotifications() },
          )
          .subscribe()
      : null

    // Agenda em tempo real: qualquer mudança nos agendamentos desta conta (link público, outro
    // aparelho da equipe) recarrega só os agendamentos, agrupando rajadas de eventos.
    let apptTimer = null
    const reloadAppointmentsSoon = () => {
      window.clearTimeout(apptTimer)
      apptTimer = window.setTimeout(() => {
        DB.getAppointments(userId).then(setAppointments).catch(() => {})
      }, 800)
    }
    const apptChannel = sb
      ? sb
          .channel(`appointments:${userId}`)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'appointments', filter: `user_id=eq.${userId}` },
            reloadAppointmentsSoon,
          )
          .subscribe()
      : null

    const poll = () => { refreshNotifications() }
    const intervalId = window.setInterval(poll, 30_000)
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return
      poll()
      // Voltou para o app (celular desbloqueado): pega o que mudou enquanto estava fora.
      reloadAppointmentsSoon()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      window.clearInterval(intervalId)
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearTimeout(apptTimer)
      if (sb && channel) sb.removeChannel(channel)
      if (sb && apptChannel) sb.removeChannel(apptChannel)
    }
  }, [userId, isDemo, activeOperator?.id, refreshNotifications, silentReloadAgenda, addToast])

  useEffect(() => {
    let alive = true
    fetchUserAccessProfile(userId, isDemo)
      .then((profile) => {
        if (!alive) return
        setAccessProfile(profile)
        setAccessProfileLoaded(true)
      })
      .catch(() => {
        if (!alive) return
        setAccessProfile(defaultAccessProfile)
        setAccessProfileLoaded(true)
      })
    return () => { alive = false }
  }, [userId, isDemo])

  useEffect(() => {
    if (isDemo) return undefined

    const refreshAccess = () => {
      fetchUserAccessProfile(userId, isDemo)
        .then((profile) => {
          setAccessProfile(profile)
          if (canUserEditByLevel(effectiveAccessLevel(profile))) {
            setPaywallOpen(false)
          }
        })
        .catch(() => {})
    }

    refreshAccess()
    const onFocus = () => refreshAccess()
    const onOnline = () => refreshAccess()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshAccess()
    }
    const intervalId = window.setInterval(refreshAccess, 60_000)

    window.addEventListener('focus', onFocus)
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(intervalId)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [userId, isDemo])

  useEffect(() => {
    applyTheme(getSavedThemeId(userId, getDefaultThemeId(isBarber)))
  }, [userId, isBarber])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const checkoutStatus = params.get('checkout')
    if (!checkoutStatus) return

    if (checkoutStatus === 'success') {
      // O teste grátis acontece no app (sem cartão); voltar do checkout com sucesso = assinatura paga
      trackPixelEvent('Subscribe', { currency: 'BRL', value: PLAN_PRICE_BRL, predicted_ltv: PLAN_PRICE_BRL * 6 })
      addToast('Pagamento confirmado. Atualizando seu acesso...', 'success')
      ;(async () => {
        for (const delay of [0, 1500, 3500]) {
          if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
          await AUTH.getSession().catch(() => null)
          const profile = await fetchUserAccessProfile(userId, isDemo)
          setAccessProfile(profile)
          if (canUserEditByLevel(effectiveAccessLevel(profile))) break
        }
      })().catch(() => {})
    } else if (checkoutStatus === 'pix_success') {
      // Pix: a Stripe confirma o pagamento pelo webhook, que pode levar alguns segundos.
      trackPixelEvent('Purchase', { currency: 'BRL', value: PLAN_PRICE_BRL })
      addToast('Pix recebido! Liberando seu acesso...', 'success')
      ;(async () => {
        for (const delay of [0, 2000, 4000, 8000, 15000]) {
          if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
          const profile = await fetchUserAccessProfile(userId, isDemo)
          setAccessProfile(profile)
          if (canUserEditByLevel(effectiveAccessLevel(profile))) {
            setPaywallOpen(false)
            addToast('Acesso liberado por 30 dias.', 'success')
            return
          }
        }
        addToast('O Pix ainda está sendo confirmado. Seu acesso libera sozinho em instantes.', 'info')
      })().catch(() => {})
    } else if (checkoutStatus === 'canceled') {
      addToast('Pagamento cancelado. Você pode tentar novamente quando quiser.', 'warning')
    }

    params.delete('checkout')
    const nextSearch = params.toString()
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
    window.history.replaceState({}, document.title, nextUrl)
  }, [addToast, userId, isDemo])

  // Gravações: devolvem o item salvo (ou true) quando o banco confirmou e false quando não.
  // No erro a mensagem já aparece aqui; a tela só mostra "salvo" quando não recebe false.
  const reportWriteError = useCallback((error) => {
    addToast(writeErrorMessage(error), 'error')
    // Horário ocupado por outra reserva: atualiza a agenda para mostrar quem pegou.
    if (/horario_ocupado/i.test(String(error?.cause?.message || ''))) {
      DB.getAppointments(userId).then(setAppointments).catch(() => {})
    }
    return false
  }, [addToast, userId])

  // ── CLIENTS ──
  const handleAddClient = async (client) => {
    if (guardRestrictedWrite('Desbloqueie para salvar clientes.')) return false
    setClients((c) => [...c, client])
    try {
      const saved = await DB.saveClient(userId, { ...client, _new: true })
      setClients((c) => c.map((x) => (x.id === saved.id ? saved : x)))
      return saved
    } catch (error) {
      setClients((c) => c.filter((x) => x.id !== client.id))
      return reportWriteError(error)
    }
  }
  const handleImportClients = async (items) => {
    if (guardRestrictedWrite('Desbloqueie para salvar clientes.')) return null
    const ids = new Set(items.map((i) => i.id))
    setClients((c) => [...c, ...items])
    try {
      const { saved, failed } = await DB.importClients(userId, items)
      const savedById = new Map(saved.map((s) => [s.id, s]))
      const failedIds = new Set(failed.map((f) => f.id))
      setClients((c) => c.filter((x) => !failedIds.has(x.id)).map((x) => savedById.get(x.id) || x))
      return { saved: saved.length, failed: failed.length }
    } catch {
      setClients((c) => c.filter((x) => !ids.has(x.id)))
      return { saved: 0, failed: items.length }
    }
  }
  const handleUpdateClient = async (client) => {
    if (guardRestrictedWrite('Desbloqueie para editar clientes.')) return false
    try {
      const saved = await DB.saveClient(userId, client)
      setClients((c) => c.map((x) => (x.id === saved.id ? saved : x)))
      return saved
    } catch (error) {
      return reportWriteError(error)
    }
  }
  const handleDeleteClient = async (id) => {
    if (guardRestrictedWrite('Desbloqueie para editar clientes.')) return false
    try {
      await DB.deleteClient(userId, id)
    } catch (error) {
      return reportWriteError(error)
    }
    setClients((c) => c.filter((x) => x.id !== id))
    return true
  }

  // ── SERVICES ──
  const handleAddService = async (svc) => {
    if (guardRestrictedWrite('Tenha acesso completo ao sistema.')) return false
    try {
      const saved = await DB.saveService(userId, { ...svc, _new: true })
      setServices((s) => [...s, saved])
      return saved
    } catch (error) {
      return reportWriteError(error)
    }
  }
  const handleUpdateService = async (svc) => {
    if (guardRestrictedWrite('Tenha acesso completo ao sistema.')) return false
    try {
      const saved = await DB.saveService(userId, svc)
      setServices((s) => s.map((x) => (x.id === saved.id ? saved : x)))
      return saved
    } catch (error) {
      return reportWriteError(error)
    }
  }
  const handleDeleteService = async (id) => {
    if (guardRestrictedWrite('Tenha acesso completo ao sistema.')) return false
    try {
      await DB.deleteService(userId, id)
    } catch (error) {
      return reportWriteError(error)
    }
    setServices((s) => s.filter((x) => x.id !== id))
    return true
  }

  // ── APPOINTMENTS ──
  const saveAppt = async (form) => {
    if (guardRestrictedWrite('Desbloqueie para criar agendamentos.')) return
    const dur = Number(form.durationMinutes) || 60
    const overlapsOther = (idToSkip) =>
      appointments.find((a) => {
        if (idToSkip && a.id === idToSkip) return false
        // Cancelado ou falta não ocupa o horário.
        if (freesSlot(a)) return false
        return apptIntervalsOverlap(form.date, form.time, dur, a.date, a.time, apptDurationMin(a))
      })
    // Horário reservado para sempre por um cliente fixo (datas depois dos horários já criados).
    const fixedSeries = fixedClientSeries({ clients, appointments })
    const reservedFor = (date) =>
      findFixedReservationConflict(
        { date, time: form.time, durationMinutes: dur, clientId: form.clientId, blocked: form.blocked },
        { series: fixedSeries }
      )
    const warnReserved = (r) =>
      addToast(`Esse horário é fixo de ${r.clientName || 'um cliente'}. Escolha outro horário ou tire o "cliente fixo" do cadastro dele.`, 'error')

    if (editAppt) {
      if (overlapsOther(editAppt.id)) { addToast('Conflito com outro horário ou bloqueio.', 'error'); return }
      const movedSlot = form.date !== editAppt.date || form.time !== editAppt.time
        || dur !== apptDurationMin(editAppt) || freesSlot(editAppt) || form.clientId !== editAppt.clientId
      const reserved = movedSlot ? reservedFor(form.date) : null
      if (reserved) { warnReserved(reserved); return }
      let saved
      try {
        saved = await DB.saveAppointment(userId, { ...form, id: editAppt.id })
      } catch (error) {
        reportWriteError(error)
        return
      }
      setAppointments((a) => a.map((x) => (x.id === editAppt.id ? saved : x)))
      setEditAppt(null); addToast('Agendamento salvo com sucesso!', 'success')
    } else {
      if (overlapsOther(null)) { addToast('Horário conflita com outro agendamento ou bloqueio.', 'error'); return }
      const reserved = reservedFor(form.date)
      if (reserved) { warnReserved(reserved); return }
      const isFixedSeries = !!form.fixedClient && !form.blocked
      const recurrenceId = isFixedSeries ? uid() : null
      const newAppt = {
        ...form,
        id: uid(),
        status: form.blocked ? 'blocked' : 'pending',
        _new: true,
        recurrenceId,
        recurrenceFrequency: isFixedSeries ? form.fixedFrequency : null,
      }
      let saved
      try {
        saved = await DB.saveAppointment(userId, newAppt)
      } catch (error) {
        reportWriteError(error)
        return
      }
      let allAppts = [...appointments, saved]
      setAppointments(allAppts)
      setNewApptModal(false)
      setNewApptInitial(null)
      addToast(form.blocked ? 'Horário bloqueado com sucesso!' : 'Agendamento criado!', 'success')
      if (!form.blocked) {
        const owner = getAccountOwner(teamMembers)
        DB.notifyOwnerStaffBooking(userId, {
          appointment: saved,
          ownerOperatorId: owner?.id,
          actorOperatorId: activeOperator?.id,
          actorName: activeOperator?.name,
          clientName: clients.find((c) => c.id === saved.clientId)?.name || '',
          serviceName: services.find((s) => s.id === saved.serviceId)?.name || '',
          teamMembers,
        }).catch(() => {})
      }

      if (isFixedSeries) {
        const createdCount = { n: 0 }
        const skippedDates = []
        let cursorDate = form.date
        for (let i = 0; i < FIXED_CLIENT_FUTURE_OCCURRENCES; i += 1) {
          cursorDate = recurrenceDateAfter(form.date, form.fixedFrequency, i + 1)
          const conflict = allAppts.find((a) =>
            !freesSlot(a) && apptIntervalsOverlap(cursorDate, form.time, dur, a.date, a.time, apptDurationMin(a))
          ) || reservedFor(cursorDate)
          if (conflict) { skippedDates.push(cursorDate); continue }
          try {
            const savedOcc = await DB.saveAppointment(userId, {
              ...form,
              id: uid(),
              date: cursorDate,
              status: 'pending',
              _new: true,
              recurrenceId,
              recurrenceFrequency: form.fixedFrequency,
            })
            allAppts = [...allAppts, savedOcc]
            createdCount.n += 1
          } catch {
            skippedDates.push(cursorDate)
          }
        }
        if (createdCount.n > 0) setAppointments(allAppts)

        const fixedClientRecord = clients.find((c) => c.id === form.clientId)
        if (fixedClientRecord) {
          const weekday = new Date(`${form.date}T12:00:00`).getDay()
          handleUpdateClient({
            ...fixedClientRecord,
            isFixed: true,
            fixedFrequency: form.fixedFrequency,
            fixedWeekday: weekday,
            fixedTime: form.time,
          }).catch(() => {})
        }

        if (createdCount.n > 0) {
          addToast(
            `Horário fixo! ${createdCount.n} próximo${createdCount.n > 1 ? 's' : ''} ${isBarber ? 'corte' : 'atendimento'}${createdCount.n > 1 ? 's' : ''} agendado${createdCount.n > 1 ? 's' : ''}.`,
            'success'
          )
        }
        if (skippedDates.length > 0) {
          addToast(
            `${skippedDates.length} data(s) da recorrência pulada(s) por conflito de horário — confira e reagende manualmente.`,
            'warning'
          )
        }
      }
    }
  }

  // Sinal via Pix (Recursos extras): a profissional confirma que o Pix caiu.
  const markDepositPaid = async (appt, paid = true) => {
    if (guardRestrictedWrite('Desbloqueie para editar agendamentos.')) return false
    try {
      const saved = await DB.saveAppointment(userId, { ...appt, depositStatus: paid ? 'paid' : 'pending' })
      setAppointments((list) => list.map((x) => (x.id === appt.id ? saved : x)))
      addToast(paid ? 'Sinal marcado como recebido.' : 'Sinal voltou para pendente.', 'success')
      return true
    } catch (error) {
      return reportWriteError(error)
    }
  }

  // Cliente fixo: mantém sempre os próximos horários da série criados. Roda ao abrir o app
  // e ao voltar para ele num novo dia (o PWA pode ficar aberto por dias).
  const fixedTopUpState = useRef({ day: null, running: false })
  const fixedTopUpData = useRef({ clients, appointments })
  fixedTopUpData.current = { clients, appointments }
  const topUpFixedSeries = useCallback(async () => {
    const today = toLocalYmd(new Date())
    const state = fixedTopUpState.current
    if (state.running || state.day === today) return
    state.running = true
    try {
      const { clients: cs, appointments: as } = fixedTopUpData.current
      const skipIds = new Set(local.get(`skippedRecurrence_${userId}`) || [])
      const planned = planFixedSeriesTopUp({ clients: cs, appointments: as, today })
        .filter((a) => !skipIds.has(a.id))
      const created = []
      for (const appt of planned) {
        try {
          created.push(await DB.saveAppointment(userId, { ...appt, _new: true }))
        } catch {
          // Já criado por outro aparelho (mesmo id) ou falha de rede: tenta de novo na próxima abertura.
        }
      }
      if (created.length > 0) {
        setAppointments((list) => {
          const ids = new Set(list.map((x) => x.id))
          return [...list, ...created.filter((x) => !ids.has(x.id))]
        })
      }
      state.day = today
    } finally {
      state.running = false
    }
  }, [userId])

  useEffect(() => {
    if (loading || loadError || !canUserEdit) return undefined
    topUpFixedSeries()
    const onVisible = () => { if (document.visibilityState === 'visible') topUpFixedSeries() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [loading, loadError, canUserEdit, topUpFixedSeries])

  const deleteAppt = async (id) => {
    if (guardRestrictedWrite('Tenha acesso completo ao sistema.')) return false
    const removed = appointments.find((x) => x.id === id)
    try {
      await DB.deleteAppointment(userId, id)
    } catch (error) {
      return reportWriteError(error)
    }
    if (removed?.recurrenceId) {
      // Apagou um horário da série do cliente fixo: não recriar essa data na renovação automática.
      const key = `skippedRecurrence_${userId}`
      const skipped = local.get(key) || []
      local.set(key, [...skipped.filter((x) => x !== id), id].slice(-500))
    }
    setAppointments((a) => a.filter((x) => x.id !== id))
    addToast('Removido.', 'success')
    return true
  }

  const markAppointmentStatus = async (appt, status, paymentData) => {
    if (guardRestrictedWrite('Desbloqueie para marcar atendimento como concluído.')) return
    try {
      const prevStatus = appt.status
      const withPayment =
        status === 'done' && paymentData
          ? {
              ...appt,
              status,
              paymentMethod: paymentData.paymentMethod,
              paymentValue: Number(paymentData.paymentValue || 0),
              paymentNotes: paymentData.paymentNotes || '',
              paidAt: new Date().toISOString(),
            }
          : { ...appt, status }
      const saved = await DB.saveAppointment(userId, withPayment)
      const merged = appointments.map((x) => (x.id === appt.id ? saved : x))
      setAppointments(merged)
      if (status === 'done' && prevStatus !== 'done') {
        const v = Number(saved.paymentValue != null ? saved.paymentValue : saved.value || 0)
        addToast(`+ R$${v.toFixed(2).replace('.', ',')} registrado 💰`, 'success')
        const todayStr = toLocalYmd(new Date())
        const totalDone = merged
          .filter((a) => a.date === todayStr && a.status === 'done')
          .reduce((s, a) => s + Number(a.paymentValue != null ? a.paymentValue : a.value || 0), 0)
        if (
          totalDone >= 100 &&
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted'
        ) {
          setTimeout(() => {
            try {
              new Notification(APP_NAME, {
                body: progressPushBody(totalDone),
                icon: '/icon-192.png',
                badge: '/icon-192.png',
                tag: `fat-${todayStr}`,
              })
            } catch (_) {}
          }, 400)
        }
      } else if (status === 'cancelled') {
        addToast('Agendamento cancelado.', 'warning')
      } else if (status === 'no_show') {
        addToast('Falta registrada. O horário ficou livre.', 'warning')
      } else if (status === 'confirmed' && prevStatus === 'pending') {
        addToast('Agendamento confirmado!', 'success')
      } else if (status === 'done') {
        addToast(isBarber ? 'Corte atualizado.' : 'Atendimento atualizado.', 'success')
      } else {
        addToast('Status atualizado.', 'success')
      }
    } catch (error) {
      if (error?.isWriteError) reportWriteError(error)
      else addToast('Não foi possível atualizar o status.', 'error')
    }
  }

  // ── CONFIG ──
  const saveConfig = async (cfg) => {
    if (guardRestrictedWrite('Organize seu negócio sem limitações.')) return false
    try {
      await DB.saveConfig(userId, cfg)
    } catch (error) {
      return reportWriteError(error)
    }
    setConfigState(cfg)
    return true
  }

  // ── INVENTORY ──
  const handleSaveInventoryItem = async (item) => {
    if (guardRestrictedWrite('Tenha acesso completo ao sistema.')) return false
    try {
      const saved = await DB.saveInventoryItem(userId, item)
      setInventoryItems((list) => {
        const exists = list.some((x) => x.id === saved.id)
        return exists ? list.map((x) => (x.id === saved.id ? saved : x)) : [...list, saved]
      })
      return saved
    } catch (error) {
      return reportWriteError(error)
    }
  }

  const handleDeleteInventoryItem = async (id) => {
    if (guardRestrictedWrite('Tenha acesso completo ao sistema.')) return false
    try {
      await DB.deleteInventoryItem(userId, id)
    } catch (error) {
      return reportWriteError(error)
    }
    setInventoryItems((list) => list.filter((x) => x.id !== id))
    return true
  }

  const handleSaveInventoryMovement = async (movement) => {
    if (guardRestrictedWrite('Tenha acesso completo ao sistema.')) return false
    try {
      const saved = await DB.saveInventoryMovement(userId, movement)
      setInventoryMovements((list) => [saved, ...list])
      return saved
    } catch (error) {
      return reportWriteError(error)
    }
  }

  // ── CASH EXPENSES ──
  const handleSaveCashExpense = async (expense) => {
    if (guardRestrictedWrite('Tenha acesso completo ao sistema.')) return
    const saved = await DB.saveCashExpense(userId, expense)
    setCashExpenses((list) => {
      const exists = list.some((x) => x.id === saved.id)
      return exists ? list.map((x) => (x.id === saved.id ? saved : x)) : [saved, ...list]
    })
    return saved
  }

  const handleDeleteCashExpense = async (id) => {
    if (guardRestrictedWrite('Tenha acesso completo ao sistema.')) return
    await DB.deleteCashExpense(userId, id)
    setCashExpenses((list) => list.filter((x) => x.id !== id))
  }

  // ── COMPAT SETTERS (para páginas que usam setClients/setServices como array-setter) ──
  // Devolvem a promessa da gravação (false quando o banco não confirmou), para a tela esperar.
  const setClientsCompat = (valOrFn) => {
    if (!canUserEdit) { guardRestrictedWrite('Desbloqueie para salvar clientes.'); return Promise.resolve(false) }
    const next = typeof valOrFn === 'function' ? valOrFn(clients) : valOrFn
    const added = next.find((c) => !clients.find((x) => x.id === c.id))
    const removed = clients.find((c) => !next.find((x) => x.id === c.id))
    const changed = next.find((c) => { const old = clients.find((x) => x.id === c.id); return old && JSON.stringify(old) !== JSON.stringify(c) })
    if (added) return handleAddClient(added)
    if (removed) return handleDeleteClient(removed.id)
    if (changed) return handleUpdateClient(changed)
    setClients(next)
    return Promise.resolve(true)
  }

  const setServicesCompat = (valOrFn) => {
    if (!canUserEdit) { guardRestrictedWrite('Tenha acesso completo ao sistema.'); return Promise.resolve(false) }
    const next = typeof valOrFn === 'function' ? valOrFn(services) : valOrFn
    const added = next.find((s) => !services.find((x) => x.id === s.id))
    const removed = services.find((s) => !next.find((x) => x.id === s.id))
    const changed = next.find((s) => { const old = services.find((x) => x.id === s.id); return old && JSON.stringify(old) !== JSON.stringify(s) })
    if (added) return handleAddService(added)
    if (removed) return handleDeleteService(removed.id)
    if (changed) return handleUpdateService(changed)
    setServices(next)
    return Promise.resolve(true)
  }

  const countSoonAppointments = () =>
    appointments.filter((a) => {
      if (a.blocked || freesSlot(a)) return false
      const diff = (new Date(a.date + 'T' + a.time) - new Date()) / 60000
      return diff > 0 && diff < 30
    }).length

  const soonItems = appointments
    .filter((a) => {
      if (a.blocked || freesSlot(a)) return false
      const diff = (new Date(a.date + 'T' + a.time) - new Date()) / 60000
      return diff > 0 && diff < 30
    })
    .sort((a, b) => String(a.time).localeCompare(String(b.time)))
    .map((a) => {
      const clientName = clients.find((c) => c.id === a.clientId)?.name || 'Cliente'
      const serviceName = services.find((s) => s.id === a.serviceId)?.name || ''
      const mins = Math.max(1, Math.round((new Date(a.date + 'T' + a.time) - new Date()) / 60000))
      return {
        id: a.id,
        date: a.date,
        title: `Em ${mins} min`,
        body: serviceName ? `${clientName} — ${serviceName}` : clientName,
      }
    })

  const visibleNotifications = notificationsForOperator(notifications, activeOperator, teamMembers)
  const unreadCount = visibleNotifications.filter((n) => !n.readAt).length
  const ownerMember = getAccountOwner(teamMembers)
  const includeUnscopedNotifs = !!(activeOperator?.id && ownerMember?.id === activeOperator.id)

  const openAgendaFromNotice = (date, appointmentId) => {
    setAgendaFocus({ date: date || toLocalYmd(new Date()), id: appointmentId || null, key: Date.now() })
    setPage('agenda')
    setInboxOpen(false)
  }

  const handleNotificationClick = async (item) => {
    if (item?.id && !item.readAt) {
      const nowIso = new Date().toISOString()
      setNotifications((prev) => prev.map((n) => (n.id === item.id ? { ...n, readAt: n.readAt || nowIso } : n)))
      DB.markNotificationsRead(userId, [item.id]).then((next) => {
        if (Array.isArray(next) && next.length) setNotifications(next)
      }).catch(() => {})
    }
    // Avisos de resposta no WhatsApp guardam o agendamento no payload.
    const appointmentId = item?.appointmentId || item?.payload?.appointmentId || null
    const date = item?.payload?.date || appointments.find((a) => a.id === appointmentId)?.date
    openAgendaFromNotice(date, appointmentId)
  }

  const handleSoonClick = (item) => {
    openAgendaFromNotice(item?.date, item?.id)
  }

  const handleMarkAllRead = async () => {
    const nowIso = new Date().toISOString()
    const visibleIds = new Set(visibleNotifications.map((n) => n.id))
    setNotifications((prev) => prev.map((n) => (
      visibleIds.has(n.id) ? { ...n, readAt: n.readAt || nowIso } : n
    )))
    DB.markAllNotificationsRead(userId, {
      operatorId: activeOperator?.id,
      includeUnscoped: includeUnscopedNotifs,
    }).then((next) => {
      if (Array.isArray(next) && next.length) setNotifications(next)
    }).catch(() => {})
  }

  const handleDeleteNotification = async (item) => {
    if (!item?.id) return
    setNotifications((prev) => prev.filter((n) => n.id !== item.id))
    DB.deleteNotifications(userId, [item.id]).then((next) => {
      if (Array.isArray(next)) setNotifications(next)
    }).catch(() => {})
  }

  const handleDeleteAllNotifications = async () => {
    if (!visibleNotifications.length) return
    if (!window.confirm('Apagar todas as notificações deste perfil?')) return
    const visibleIds = new Set(visibleNotifications.map((n) => n.id))
    setNotifications((prev) => prev.filter((n) => !visibleIds.has(n.id)))
    DB.deleteAllNotifications(userId, {
      operatorId: activeOperator?.id,
      includeUnscoped: includeUnscopedNotifs,
    }).then((next) => {
      if (Array.isArray(next)) setNotifications(next)
    }).catch(() => {})
  }

  const copyBookingLink = async () => {
    const professionalId = userId

    if (!professionalId || professionalId === 'demo_user') {
      addToast('Link de agendamento indisponivel no modo de teste.', 'warning')
      return
    }

    const link = bookingLinkFor(window.location.origin, professionalId, config?.bookingSlug)

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link)
        addToast('Link copiado!', 'success')
        return
      }
    } catch {}

    try {
      const temp = document.createElement('textarea')
      temp.value = link
      temp.setAttribute('readonly', '')
      temp.style.position = 'fixed'
      temp.style.opacity = '0'
      temp.style.pointerEvents = 'none'
      temp.style.left = '-9999px'
      temp.style.top = '0'
      document.body.appendChild(temp)
      temp.focus()
      temp.select()
      const copied = document.execCommand('copy')
      document.body.removeChild(temp)
      if (copied) {
        addToast('Link copiado!', 'success')
        return
      }
    } catch {}

    window.prompt('Copie o link de agendamento:', link)
    addToast('Não foi possível copiar automaticamente. Copie manualmente.', 'warning')
  }

  if (loading) return <DashboardSkeleton />

  if (loadError) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, background: 'var(--off-white)' }}>
        <div style={{ background: 'var(--surface)', borderRadius: 16, padding: 28, border: '1px solid var(--rose-light)', maxWidth: 400, textAlign: 'center' }}>
          <p style={{ fontSize: 16, fontWeight: 600, color: 'var(--text)', marginBottom: 8 }}>Algo deu errado ao carregar</p>
          <p style={{ fontSize: 13, color: 'var(--text-light)', marginBottom: 18 }}>Verifique sua internet e tente novamente.</p>
          <button
            type="button"
            onClick={() => reloadData()}
            style={{
              background: 'var(--rose-deep)', color: '#fff', border: 'none', borderRadius: 10, padding: '12px 24px', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
            }}
          >
            Tentar de novo
          </button>
        </div>
      </div>
    )
  }

  const accessValue = {
    plan: accessProfile.plan,
    accessLevel: accessProfile.accessLevel,
    subscriptionExpiresAt: accessProfile.subscriptionExpiresAt,
    professionalType: accessProfile.professionalType,
    canUserEdit,
    checkoutUrl: CHECKOUT_URL,
    openPaywall,
  }

  const operatorValue = {
    operator: activeOperator,
    teamMembers,
    selectOperator: handleOperatorSelected,
    requestOperatorSwitch,
    refreshTeamMembers,
  }

  if (operatorGateOpen) {
    return (
      <OperatorSelect
        userId={userId}
        teamMembers={teamMembers}
        sessionName={session?.name}
        setupMode={teamMembers.filter((m) => m.active !== false).length === 0}
        onSelected={handleOperatorSelected}
        onTeamUpdated={refreshTeamMembers}
      />
    )
  }

  return (
    <AccessProvider value={accessValue}>
    <OperatorContext.Provider value={operatorValue}>
    <div style={{ display: 'flex', minHeight: '100vh', minWidth: 0, width: '100%', background: 'var(--off-white)' }}>
      <Sidebar
        active={page}
        setActive={setPage}
        open={sidebarOpen}
        setOpen={setSidebarOpen}
        session={session}
        onLogout={onLogout}
        allowedNavIds={isDemo ? DEMO_ALLOWED_PAGES : null}
        isBarber={isBarber}
        showLashSimulator={lashSimulatorEnabled}
      />


      <BottomNav
        active={page}
        onNavigate={(id) => { setSidebarOpen(false); setPage(id) }}
        onNew={() => {
          if (guardRestrictedWrite('Desbloqueie para criar agendamentos.')) return
          setNewApptInitial(null)
          setNewApptModal(true)
        }}
        onMore={() => setSidebarOpen(true)}
      />
      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: '100vh', minWidth: 0, overflow: 'visible' }}>
        <Topbar
          title={NAV_TITLES[page]}
          setOpen={setSidebarOpen}
          notifs={unreadCount + countSoonAppointments()}
          inbox={{
            unreadCount,
            soonCount: soonItems.length,
            items: visibleNotifications,
            soonItems,
            open: inboxOpen,
            onToggle: () => setInboxOpen((v) => !v),
            onClose: () => setInboxOpen(false),
            onItemClick: handleNotificationClick,
            onSoonClick: handleSoonClick,
            onMarkAllRead: handleMarkAllRead,
            onDeleteItem: handleDeleteNotification,
            onDeleteAll: handleDeleteAllNotifications,
          }}
          onNewAppt={() => {
            if (guardRestrictedWrite('Desbloqueie para criar agendamentos.')) return
            setNewApptInitial(null)
            setNewApptModal(true)
          }}
          offline={!online}
          isDemo={isDemo}
          canUserEdit={canUserEdit}
          trialDays={trialDays}
          accessEnded={accessEnded}
          trialExpired={trialExpired}
          pixDaysLeft={pixDaysLeft}
          onUpgrade={() => openPaywall(accessEnded ? '' : 'Organize seu negócio sem limitações')}
          operator={activeOperator}
          onSwitchOperator={requestOperatorSwitch}
        />
        {isDemo && (
          <div style={{ margin: '12px 16px 0', padding: '12px 14px', borderRadius: 12, background: 'var(--rose-light)', border: '1px solid var(--rose)', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <p style={{ flex: '1 1 220px', margin: 0, fontSize: 13, color: 'var(--text)', lineHeight: 1.45 }}>
              <strong>Você está na demonstração.</strong> Teste à vontade: crie clientes e agendamentos. Nada aqui vai para a nuvem.
            </p>
            <button
              type="button"
              onClick={() => {
                onLogout()
                window.location.assign('/?mode=signup')
              }}
              style={{ border: 'none', borderRadius: 999, padding: '9px 16px', background: 'var(--rose-deep)', color: '#fff', fontWeight: 700, fontSize: 13, fontFamily: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap' }}
            >
              Criar minha conta grátis
            </button>
          </div>
        )}

        <div className="es-has-bottom-nav" style={{ flex: 1, minWidth: 0, overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
          <Suspense fallback={<Spinner text="Carregando..." />}>
          {page === 'dashboard' && (
            <Dashboard
              appointments={appointments}
              cashExpenses={cashExpenses}
              clients={clients}
              services={services}
              config={config}
              isBarber={isBarber}
              onGoAgenda={() => setPage('agenda')}
              onNewAppointment={() => {
                if (guardRestrictedWrite('Desbloqueie para criar agendamentos.')) return
                setNewApptInitial(null)
                setNewApptModal(true)
              }}
              onGoClients={() => setPage('clients')}
              canUserEdit={canUserEdit}
              onUpgrade={() => openPaywall('Desbloqueie para salvar clientes')}
              onCopyBookingLink={copyBookingLink}
              firstSteps={isDemo ? null : {
                userId,
                onNewClient: () => { setClientsAutoNew(true); setPage('clients') },
                onReminder: () => {
                  setSettingsTab('whatsapp'); setPage('settings')
                  setTimeout(() => {
                    document.getElementById('whatsapp-auto-reminder')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }, 350)
                },
                onServices: () => setPage('services'),
              }}
            />
          )}
          {page === 'agenda' && (
            <Agenda
              appointments={appointments}
              clients={clients}
              services={services}
              isBarber={isBarber}
              config={config}
              onNew={saveAppt}
              onEdit={(appt) => {
                if (guardRestrictedWrite('Desbloqueie para editar agendamentos.')) return
                setEditAppt(appt)
              }}
              onDelete={deleteAppt}
              onMarkStatus={markAppointmentStatus}
              onMarkDeposit={markDepositPaid}
              addToast={addToast}
              canUserEdit={canUserEdit}
              onBlockedAction={guardRestrictedWrite}
              onUpgrade={() => openPaywall('Desbloqueie para criar agendamentos')}
              onGoSettings={() => { setSettingsTab('agenda'); setPage('settings') }}
              focusAppointment={agendaFocus}
            />
          )}
          {page === 'clients' && (
            <Clients
              initialView={clientsInitialView}
              autoOpenNew={clientsAutoNew}
              clients={clients}
              setClients={setClientsCompat}
              onImportClients={handleImportClients}
              appointments={appointments}
              services={services}
              isBarber={isBarber}
              professionalType={professionalType}
              config={config}
              userId={userId}
              onOpenSettings={() => {
                setSettingsTab('whatsapp'); setPage('settings')
                setTimeout(() => {
                  document.getElementById('whatsapp-maintenance-reminder')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }, 350)
              }}
              addToast={addToast}
              onScheduleAfterCreate={(clientId) => {
                if (guardRestrictedWrite('Desbloqueie para criar agendamentos.')) return
                setNewApptInitial({ clientId })
                setNewApptModal(true)
                setPage('dashboard')
              }}
              canUserEdit={canUserEdit}
              onBlockedAction={guardRestrictedWrite}
              onUpgrade={handleUpgrade}
            />
          )}
          {page === 'loyalty' && (
            <LoyaltyScanner
              userId={userId}
              isDemo={isDemo}
              addToast={addToast}
              canUserEdit={canUserEdit}
              onBlockedAction={guardRestrictedWrite}
            />
          )}
          {page === 'services' && <Services services={services} setServices={setServicesCompat} appointments={appointments} addToast={addToast} isBarber={isBarber} />}
          {page === 'inventory' && (
            <Inventory
              items={inventoryItems}
              movements={inventoryMovements}
              onSaveItem={handleSaveInventoryItem}
              onDeleteItem={handleDeleteInventoryItem}
              onSaveMovement={handleSaveInventoryMovement}
              addToast={addToast}
            />
          )}
          {page === 'finance' && (
            <Finance
              appointments={appointments}
              services={services}
              clients={clients}
              config={config}
              setConfig={saveConfig}
              isBarber={isBarber}
              cashExpenses={cashExpenses}
              onSaveCashExpense={handleSaveCashExpense}
              onDeleteCashExpense={handleDeleteCashExpense}
              addToast={addToast}
            />
          )}
          {page === 'reports' && <Reports appointments={appointments} services={services} clients={clients} isBarber={isBarber} />}
          {page === 'activity' && <ActivityLog userId={userId} />}
          {page === LASH_SIMULATOR_PAGE && lashSimulatorEnabled && (
            <Suspense fallback={<Spinner text="Abrindo o simulador..." />}>
              <LashSimulatorPage
                isDemo={isDemo}
                canUserEdit={canUserEdit}
                addToast={addToast}
                onUpgrade={openPaywall}
              />
            </Suspense>
          )}
          {page === 'settings' && (
            <Settings
              tab={settingsTab}
              onTabChange={setSettingsTab}
              config={config}
              setConfig={saveConfig}
              addToast={addToast}
              session={session}
              professionalType={professionalType}
              onLogout={onLogout}
              isDemo={isDemo}
              teamMembers={teamMembers}
              onTeamMembersChange={setTeamMembers}
              refreshTeamMembers={refreshTeamMembers}
              exportData={{ clients, appointments, services, cashExpenses }}
            />
          )}
          </Suspense>
        </div>
      </main>

      {/* Modals */}
      <Modal open={newApptModal} onClose={() => { setNewApptModal(false); setNewApptInitial(null) }} title="Novo Agendamento">
        <AppointmentForm
          key={newApptInitial?.clientId || 'new'}
          initial={newApptInitial || undefined}
          clients={clients}
          services={services}
          isBarber={isBarber}
          onClose={() => { setNewApptModal(false); setNewApptInitial(null) }}
          onSave={saveAppt}
        />
      </Modal>
      <Modal open={!!editAppt} onClose={() => setEditAppt(null)} title="Editar Agendamento">
        {editAppt && <AppointmentForm initial={editAppt} clients={clients} services={services} isBarber={isBarber} onClose={() => setEditAppt(null)} onSave={saveAppt} />}
      </Modal>

      <Modal open={pwaOnboardingOpen} onClose={dismissPwaOnboarding} title="Instale o app no celular">
        <p style={{ fontSize: 14, color: 'var(--text-mid)', lineHeight: 1.6, marginBottom: 12 }}>
          Em poucos passos, você coloca o {APP_NAME} na tela inicial e abre como aplicativo.
        </p>

        {isIosDevice ? (
          <ol style={{ margin: '0 0 14px 18px', color: 'var(--text)', lineHeight: 1.7, fontSize: 13 }}>
            <li>Toque no botao Compartilhar do Safari.</li>
            <li>Role o menu e toque em Adicionar à Tela de Início.</li>
            <li>Confirme em Adicionar para criar o icone do app.</li>
          </ol>
        ) : (
          <ol style={{ margin: '0 0 14px 18px', color: 'var(--text)', lineHeight: 1.7, fontSize: 13 }}>
            <li>Toque no menu do navegador (três pontos).</li>
            <li>Escolha Instalar app ou Adicionar a tela inicial.</li>
            <li>Confirme para finalizar a instalação.</li>
          </ol>
        )}

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {pwaCanInstall && !isIosDevice && (
            <button
              type="button"
              onClick={() => { installFromOnboarding() }}
              style={{ background: 'var(--rose-deep)', color: '#fff', border: 'none', borderRadius: 10, padding: '10px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
            >
              Instalar agora
            </button>
          )}
          <button
            type="button"
            onClick={() => { setSettingsTab('conta'); setPage('settings'); dismissPwaOnboarding() }}
            style={{ background: 'var(--surface)', color: 'var(--rose-dark)', border: '1px solid var(--rose-light)', borderRadius: 10, padding: '10px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
          >
            Ver em Configurações
          </button>
          <button
            type="button"
            onClick={dismissPwaOnboarding}
            style={{ background: 'transparent', color: 'var(--text-light)', border: '1px solid var(--rose-light)', borderRadius: 10, padding: '10px 14px', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}
          >
            Entendi
          </button>
        </div>
      </Modal>

      <Modal open={whatsNewOpen} onClose={dismissWhatsNew} title="Novidades no Easy Studio">
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', background: 'var(--rose-light)', borderRadius: 14, padding: 14, marginBottom: 18 }}>
          <div style={{ width: 38, height: 38, minWidth: 38, borderRadius: 10, background: '#25D366', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="whatsapp" size={18} color="#fff" />
          </div>
          <div>
            <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)', marginBottom: 3 }}>
              {isBarber ? 'O cliente confirma respondendo SIM' : 'A cliente confirma respondendo SIM'}
            </p>
            <p style={{ fontSize: 13, color: 'var(--text-mid)', lineHeight: 1.5 }}>
              O lembrete automático agora pede confirmação. Quando {isBarber ? 'ele' : 'ela'} responde SIM, o horário vira <b>Confirmado</b> sozinho na agenda.
              Se pedir para remarcar, você recebe um aviso no sininho.
              {config.whatsappAutoEnabled ? ' Já está funcionando na sua conta.' : <> Para usar, ligue o lembrete em <b>Configurações › WhatsApp</b>.</>}
            </p>
          </div>
        </div>

        <p style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-light)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 12 }}>
          Também chegou
        </p>
        <ol style={{ listStyle: 'none', padding: 0, margin: '0 0 14px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {[
            {
              icon: 'clock',
              title: 'Botão "Faltou" na agenda',
              body: <>Marque quem não veio: o horário fica livre e os <b>Relatórios</b> passam a mostrar faltas, cancelamentos e {isBarber ? 'clientes novos' : 'clientes novas'}.</>,
            },
            {
              icon: 'dollar',
              title: 'Sinal via Pix no link de agendamento',
              body: <>Quem marca pelo link vê o valor do sinal e um Pix copia e cola para a sua chave. O dinheiro cai direto na sua conta.</>,
            },
            {
              icon: 'shield',
              title: `Ficha ${isBarber ? 'do cliente' : 'da cliente'}`,
              body: <>Anamnese, termo de consentimento assinado no celular e fotos de antes e depois, guardados com segurança.</>,
            },
            {
              icon: 'gift',
              title: 'E mais',
              body: <>Link curto com o nome do seu espaço, aniversariantes da semana, custos fixos e taxas no lucro e planilha com todos os seus dados.</>,
            },
          ].map((item) => (
            <li key={item.title} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <span style={{ width: 28, height: 28, minWidth: 28, borderRadius: 999, background: 'var(--off-white)', border: '1px solid var(--rose-light)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={item.icon} size={14} color="var(--rose-deep)" />
              </span>
              <div>
                <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginBottom: 2 }}>{item.title}</p>
                <p style={{ fontSize: 12, color: 'var(--text-mid)', lineHeight: 1.55 }}>{item.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <p style={{ fontSize: 12, color: 'var(--text-light)', lineHeight: 1.5, margin: '0 0 18px' }}>
          Sinal, ficha e os outros extras começam desligados: ligue só o que quiser em <b>Configurações › Recursos extras</b>.
        </p>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => {
              setSettingsTab('extras')
              setPage('settings')
              dismissWhatsNew()
            }}
            style={{ background: 'var(--rose-deep)', color: '#fff', border: 'none', borderRadius: 10, padding: '10px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
          >
            Ver recursos extras
          </button>
          <button
            type="button"
            onClick={dismissWhatsNew}
            style={{ background: 'transparent', color: 'var(--text-light)', border: '1px solid var(--rose-light)', borderRadius: 10, padding: '10px 14px', fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}
          >
            Depois
          </button>
        </div>
      </Modal>

      <Toast toasts={toasts} removeToast={removeToast} />
      <PaywallModal
        open={paywallOpen}
        onClose={() => setPaywallOpen(false)}
        subtitle={paywallHint}
        onUpgrade={handleUpgrade}
        onPix={handlePixCheckout}
        trialDays={trialDays}
        trialExpired={trialExpired}
        accessExpired={accessEnded && !trialExpired && accessProfile.plan !== 'free'}
        pixDaysLeft={pixDaysLeft}
      />

      {/* PWA update banner */}
      {swUpdateReady && (
        <div style={{ position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 10001, background: 'linear-gradient(135deg, var(--rose-deep) 0%, var(--rose-dark) 100%)', color: '#fff', padding: '14px 18px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, flexWrap: 'wrap', boxShadow: '0 -8px 32px rgba(44,26,30,0.2)' }}>
          <span style={{ fontSize: 14, fontWeight: 500 }}>Nova versão do app disponível.</span>
          <button type="button" onClick={() => { if (window.__lashPwaApplyUpdate) window.__lashPwaApplyUpdate() }} style={{ background: 'var(--surface)', color: 'var(--rose-dark)', border: 'none', borderRadius: 10, padding: '8px 18px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
            Atualizar agora
          </button>
          <button type="button" onClick={() => setSwUpdateReady(false)} style={{ background: 'transparent', color: 'rgba(255,255,255,0.85)', border: '1px solid rgba(255,255,255,0.4)', borderRadius: 10, padding: '8px 14px', fontSize: 12, fontWeight: 500, cursor: 'pointer', fontFamily: 'inherit' }}>
            Depois
          </button>
        </div>
      )}
    </div>
    </OperatorContext.Provider>
    </AccessProvider>
  )
}

// ─── APP ROOT ─────────────────────────────────────────────────────────────────
const PasswordRecoveryScreen = ({ onBackToLogin }) => {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)

  const submit = async () => {
    if (!password) { setError('Preencha a nova senha.'); return }
    if (password.length < 6) { setError('A senha deve ter ao menos 6 caracteres.'); return }
    if (password !== confirm) { setError('As senhas não coincidem.'); return }

    setLoading(true)
    setError('')
    try {
      await AUTH.changePassword(password)
      await AUTH.signOut()
      AUTH.clearLocalSession()
      clearRecoveryUrl()
      setRecoveryFlowActive(false)
      setDone(true)
    } catch (e) {
      setError(e?.message || 'Não foi possível redefinir sua senha.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--off-white)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div className="auth-card" style={{ width: '100%', maxWidth: 420 }}>
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <div style={{ width: 56, height: 56, borderRadius: 16, background: 'linear-gradient(135deg, var(--rose) 0%, var(--rose-deep) 100%)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 14, boxShadow: '0 8px 24px rgba(193,123,130,0.35)', color: '#fff', fontSize: 24 }}>
            ★
          </div>
          <h1 className="serif" style={{ fontSize: 26, fontWeight: 500, color: 'var(--text)', marginBottom: 4 }}>{APP_NAME}</h1>
          <p style={{ fontSize: 13, color: 'var(--text-light)', lineHeight: 1.6 }}>
            {done ? 'Senha atualizada com sucesso.' : 'Crie sua nova senha para voltar ao app.'}
          </p>
        </div>

        <div style={{ background: 'var(--surface)', borderRadius: 20, padding: '28px 28px 24px', border: '1px solid var(--rose-light)', boxShadow: '0 4px 40px rgba(139,77,85,0.08)' }}>
          {done ? (
            <>
              <div style={{ padding: '12px 14px', background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: 10, fontSize: 13, color: '#065F46', lineHeight: 1.6 }}>
                Sua senha foi redefinida. Agora entre com a nova senha.
              </div>
              <button onClick={onBackToLogin} style={{ width: '100%', marginTop: 18, padding: '12px 0', borderRadius: 12, border: 'none', fontFamily: 'inherit', fontSize: 14, fontWeight: 600, cursor: 'pointer', background: 'var(--rose-deep)', color: '#fff' }}>
                Ir para login
              </button>
            </>
          ) : (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-light)', display: 'block', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Nova senha</label>
                  <input type="password" value={password} onChange={(e) => { setPassword(e.target.value); setError('') }} onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder="Minimo 6 caracteres" style={{ width: '100%', padding: '10px 14px', border: '1.5px solid var(--border-mid)', borderRadius: 10, fontSize: 14, color: 'var(--text)', background: 'var(--surface)', fontFamily: 'inherit' }} />
                </div>
                <div>
                  <label style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-light)', display: 'block', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Confirmar senha</label>
                  <input type="password" value={confirm} onChange={(e) => { setConfirm(e.target.value); setError('') }} onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder="Repita a nova senha" style={{ width: '100%', padding: '10px 14px', border: '1.5px solid var(--border-mid)', borderRadius: 10, fontSize: 14, color: 'var(--text)', background: 'var(--surface)', fontFamily: 'inherit' }} />
                </div>
              </div>

              {error && (
                <div style={{ marginTop: 12, padding: '9px 14px', background: '#FEE2E2', border: '1px solid #FECACA', borderRadius: 8, fontSize: 13, color: '#991B1B' }}>
                  {error}
                </div>
              )}

              <button onClick={submit} disabled={loading} style={{ width: '100%', marginTop: 20, padding: '12px 0', borderRadius: 12, border: 'none', fontFamily: 'inherit', fontSize: 14, fontWeight: 600, cursor: loading ? 'not-allowed' : 'pointer', background: loading ? 'var(--rose)' : 'var(--rose-deep)', color: '#fff' }}>
                {loading ? 'Salvando...' : 'Salvar nova senha'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

const App = () => {
  const [session, setSession] = useState(null)
  const [checking, setChecking] = useState(true)
  const [recoveryMode, setRecoveryMode] = useState(() => isRecoveryFlowActive())
  const [isBookingPublicPath, setIsBookingPublicPath] = useState(() => isBookingPath())
  const [bookingProfessionalId, setBookingProfessionalId] = useState(() => getBookingProfessionalIdFromPath())
  const [isLoyaltyPublicPath, setIsLoyaltyPublicPath] = useState(() => isLoyaltyPath())
  const [loyaltyProfessionalId, setLoyaltyProfessionalId] = useState(() => getLoyaltyProfessionalIdFromPath())

  useEffect(() => {
    const syncRouteState = () => {
      setIsBookingPublicPath(isBookingPath())
      setBookingProfessionalId(getBookingProfessionalIdFromPath())
      setIsLoyaltyPublicPath(isLoyaltyPath())
      setLoyaltyProfessionalId(getLoyaltyProfessionalIdFromPath())
    }
    window.addEventListener('popstate', syncRouteState)
    return () => window.removeEventListener('popstate', syncRouteState)
  }, [])

  useEffect(() => {
    const sb = initSupabase(SUPABASE_URL, SUPABASE_KEY)
    if (isRecoveryFlowActive()) {
      setRecoveryFlowActive(true)
      setRecoveryMode(true)
    }

    const authSubscription = sb?.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryFlowActive(true)
        setRecoveryMode(true)
      }
    })

    AUTH.getSession()
      .then(async (s) => {
        if (s) {
          if (isRecoveryFlowActive()) {
            setRecoveryMode(true)
            return
          }
          setSession(s)
          return
        }

        const params = new URLSearchParams(window.location.search)
        const wantsDemo = params.get('demo') === '1' || params.get('trial') === '1'
        const professionalType = params.get('professional_type') || params.get('area') || DEFAULT_PROFESSIONAL_TYPE
        if (!wantsDemo) return

        const demoSession = await AUTH.createDemoSession(professionalType)
        AUTH.saveLocalSession(demoSession)
        setSession(demoSession)
        params.delete('demo')
        params.delete('trial')
        params.delete('professional_type')
        params.delete('area')
        const nextSearch = params.toString()
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
        window.history.replaceState({}, document.title, nextUrl)
      })
      .finally(() => setChecking(false))

    return () => {
      authSubscription?.data?.subscription?.unsubscribe?.()
    }
  }, [])

  if (isBookingPublicPath) return <Suspense fallback={<Spinner text="Carregando..." />}><PublicBooking professionalId={bookingProfessionalId} /></Suspense>
  if (isLoyaltyPublicPath) return <Suspense fallback={<Spinner text="Carregando..." />}><PublicLoyalty professionalId={loyaltyProfessionalId} /></Suspense>

  if (checking) return <Spinner text="Carregando..." />

  if (recoveryMode) {
    return (
      <PasswordRecoveryScreen
        onBackToLogin={() => {
          setSession(null)
          setRecoveryMode(false)
        }}
      />
    )
  }

  if (!session) {
    return (
      <AuthScreen
        onLogin={(s) => { AUTH.saveLocalSession(s); setSession(s) }}
      />
    )
  }

  return (
    <AppMain
      session={session}
      onLogout={() => {
        if (session?.userId) {
          clearOperatorSession(session.userId)
          clearUserCache(session.userId)
        }
        AUTH.signOut()
        AUTH.clearLocalSession()
        setSession(null)
      }}
    />
  )
}

export default App
