import { alertDestination } from './attention'
import './plans.css'
import { tr, systemText, localizedDemo, ensureLanguage } from './language'
import { lazy, Suspense, useMemo, useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { ChevronDown, X, Download, Smartphone, Check, RefreshCw } from 'lucide-react'
import {
  AntBell as Bell,
  AntProgress as ChartNoAxesColumn,
  AntHome as House,
  AntParty as Users,
  AntGoals as Flag,
  AntAdd as Plus,
  AntArrowUpRight as ArrowUpRight,
  AntChevronRight as ChevronRight,
} from './ant-icons'
import { type Data, type VisibleGoal } from '../shared'
import {
  api,
  apiState,
  ios,
  android,
  uid,
  tg,
  isTelegram,
  joinCode,
  clearJoinCode,
  installable,
  setBearerToken,
} from './api'
import {
  Avatar,
  Home,
  Goals,
  Party,
  Statistics,
  Sheet,
  fmt,
  setClockOffset,
  type Props,
  type Page,
  type Open,
  type Run,
} from './ui'
const Auth = lazy(() => import('./forms').then((m) => ({ default: m.Auth })))
const Report = lazy(() => import('./forms').then((m) => ({ default: m.Report })))
const Detail = lazy(() => import('./forms').then((m) => ({ default: m.Detail })))
const Installation = lazy(() => import('./forms').then((m) => ({ default: m.Installation })))
const Invite = lazy(() => import('./forms').then((m) => ({ default: m.Invite })))
const TelegramSettings=lazy(()=>import('./telegram').then(m=>({default:m.TelegramSettings})))
const Plans = lazy(()=>import('./plans').then(m=>({default:m.Plans})))
const Insights = lazy(()=>import('./plan-insights').then(m=>({default:m.Insights})))
const Profile = lazy(() => import('./profile').then((m) => ({ default: m.Profile })))
const Members = lazy(() => import('./profile').then((m) => ({ default: m.Members })))
const Create = lazy(() => import('./create').then((m) => ({ default: m.Create })))
const Admin = lazy(() => import('./admin').then((m) => ({ default: m.Admin })))
const GroupCommitmentCreate = lazy(() =>
  import('./party-v2').then((m) => ({ default: m.GroupCommitmentCreate })),
)
const PartnerCard = lazy(() => import('./partner').then((m) => ({ default: m.PartnerCard })))
const ChallengeCreate = lazy(() => import('./challenges').then((m) => ({ default: m.ChallengeCreate })))
const MilestoneCelebration = lazy(() =>
  import('./streaks').then((m) => ({ default: m.MilestoneCelebration })),
)
const WeeklyReportModal = lazy(() =>
  import('./weekly-report').then((m) => ({ default: m.WeeklyReportModal })),
)
import './fonts.css'
import './style.css'
import './weekly.css'
import { LanguagePicker, useLanguage } from './language'
import {
  isPushEnabled,
  maybeSendDailyMotivation,
} from './push'
import { dateKey } from '../shared'
const PushOnboarding = lazy(() => import('./push-onboarding').then((m) => ({ default: m.PushOnboarding })))
const pages = [
  ['home', 'Главная', House],
  ['goals', 'Цели', Flag],
  ['party', 'Пати', Users],
  ['stats', 'Статистика', ChartNoAxesColumn],
] as const
const titles: Record<string, string> = {
  telegram:'Уведомления Telegram',
  plans:'Тарифы ANT',
  insights:'ИИ-партнёр и аналитика',
  teamInsights:'Командная аналитика',
  profile: 'Профиль',
  install: 'На главный экран',
  login: 'Вход в ANT',
  register: 'Личный профиль',
  notifications: 'Уведомления',
  pushOnboarding: 'Настройка уведомлений',
  new: 'Новое обязательство',
  detail: 'Обязательство',
  submit: 'Отправить отчёт',
  appeal: 'Подать апелляцию',
  inviteFriend: 'Пригласить друга',
  inviteTeam: 'Пригласить в пати',
  members: 'Участники',
  partyCreate: 'Новая пати',
  groupNew: 'Групповое обязательство',
  challengeNew: 'Новый челлендж',
  partner: 'Партнёр ответственности',
  weeklyReport: 'Итоги недели',
  join: 'Вас пригласили',
  delete: 'Удалить профиль?',
  case: 'Проверка',
  access: 'Личный профиль',
}
let earlyPrompt: any = null
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  earlyPrompt = e
})
function App() {
  const language = useLanguage()
  const [rawData, set] = useState<Data>(),
    [page, pageSet] = useState<Page>('home'),
    [modal, show] = useState({ name: '', id: '' }),
    [authTitle, setAuthTitle] = useState<'login' | 'register'>('login'),
    [now, time] = useState(Date.now()),
    [busy, wait] = useState(false),
    [error, err] = useState(''),
    [toast, say] = useState(''),
    [toastKind, setToastKind] = useState<'default' | 'success'>('default'),
    [offline, disconnect] = useState(false),
    [install, setInstall] = useState(installable() && !localStorage.getItem('ant.install')),
    [installPrompt, setInstallPrompt] = useState<any>(() => earlyPrompt),
    [theme, changeTheme] = useState(localStorage.getItem('ant.theme') || 'dark'),
    [caseData, readCase] = useState<VisibleGoal>(),
    [setup, setSetup] = useState(''),
    [adminRev, bumpAdmin] = useState(0),
    [pendingPushUser, setPendingPushUser] = useState('')
  const d = useMemo(() => rawData && localizedDemo(rawData, language), [rawData, language])
  const syncedLang = useRef<{ id: string; lang?: string }>({ id: '' })
  useEffect(() => {
    if (!d?.me.tg) return
    if (syncedLang.current.id !== d.me.id) {
      syncedLang.current = { id: d.me.id, lang: d.me.language }
    }
    if (syncedLang.current.lang === language) return
    const target = language
    syncedLang.current.lang = target
    api('do', { action: 'language', language: target }).catch(() => {
      if (syncedLang.current.lang === target) syncedLang.current.lang = d.me.language
    })
  }, [d?.me.tg, d?.me.id, d?.me.language, language])
  const ref = useRef<Data | undefined>(undefined),
    offset = useRef(0),
    after = useRef(''),
    mutating = useRef(false),
    retry = useRef({ body: '', key: '' }),
    seq = useRef(0),
    stateEtag = useRef(''),
    openedInvite = useRef('')
  const fail = (e: unknown) => err(e instanceof Error ? e.message : String(e))
  const hideInstall = () => {
    setInstall(false)
    localStorage.setItem('ant.install', '1')
  }
  const close = () => {
    if (['register', 'login', 'access'].includes(modal.name)) {
      if (after.current === 'alert') clearAlertLink()
      after.current = ''
    }
    if (modal.name === 'install') hideInstall()
    if (modal.name === 'join') {
      clearJoinCode()
      history.replaceState(null, '', '/')
    }
    err('')
    show({ name: '', id: '' })
  }
  const open: Open = (name, id = '') => {
    err('')
    if (name === 'case') {
      readCase(undefined)
      api('case/' + id)
        .then(readCase)
        .catch(fail)
    }
    if (['partyCreate', 'inviteTeam'].includes(name) && ref.current?.me.demo) {
      after.current = 'party'
      name = 'access'
    }
    if (name === 'inviteTeam' && !ref.current?.team?.code) name = 'regenerate'
    if (name === 'login' || name === 'register') setAuthTitle(name)
    show({ name, id })
  }
  // A server-confirmed new account is eligible exactly once. Preserve an active
  // invitation or resumed draft, and show the guide once that dialog is closed.
  useEffect(() => {
    if (!d || d.me.demo || modal.name) return
    const user = d.me.id
    const key = 'ant.push.onboarding.' + user
    let pending = pendingPushUser === user
    try { pending ||= localStorage.getItem(key) === 'pending' } catch {}
    if (!pending) return
    try { localStorage.setItem(key, 'seen') } catch {}
    setPendingPushUser('')
    open('pushOnboarding')
  }, [d?.me.id, d?.me.demo, modal.name, pendingPushUser])
  const go = (p: Page) => {
    close()
    pageSet(p)
    window.scrollTo(0, 0)
  }
  async function refresh(): Promise<Data> {
    const stamp = ++seq.current
    const res = await apiState<Data>(joinCode(), stateEtag.current)
    if (stamp !== seq.current) return res.changed ? res.data : (ref.current as Data)
    stateEtag.current = res.etag
    if (!res.changed && ref.current) {
      offset.current = res.now - Date.now()
      setClockOffset(offset.current)
      time(res.now)
      disconnect(false)
      return ref.current
    }
    if (!res.changed) {
      stateEtag.current = ''
      return refresh()
    }
    const state = res.data
    if (ref.current && ref.current.me.id !== state.me.id) {
      show({ name: '', id: '' })
      pageSet('home')
    }
    set(state)
    ref.current = state
    offset.current = state.now - Date.now()
    setClockOffset(offset.current)
    time(state.now)
    disconnect(false)
    if (!state.me.demo && !sessionStorage.getItem('ant.app_open')) {
      sessionStorage.setItem('ant.app_open', '1')
      api('do', { action: 'analytics', name: 'app_open' }).catch(() => {})
    }
    return state
  }
  function clearAlertLink() {
    const url = new URL(location.href)
    url.searchParams.delete('alert')
    history.replaceState(history.state, '', url)
  }
  function openAlert(state: Data, id: string) {
    const route = alertDestination(state, id)
    open(route.name, route.name === 'detail' ? route.id : '')
    if (route.name === 'notifications' && route.unavailable) {
      say(tr('Ссылка больше недоступна. Проверьте свои уведомления.'))
    }
  }
  function link(state: Data) {
    const jCode = joinCode()
    if (jCode) {
      if (openedInvite.current !== jCode) {
        openedInvite.current = jCode
        api('do', { action: 'analytics', name: 'invite_opened' }).catch(() => {})
      }
      if (state.me.demo) {
        after.current = 'join'
        open('register')
      } else {
        if (
          state.pending?.kind &&
          ['group', 'group_commitment', 'partner', 'friend'].includes(state.pending.kind)
        ) {
          pageSet('party')
        } else if (state.pending?.kind === 'challenge') {
          pageSet('goals')
        }
        open('join')
      }
      return
    }
    const url = new URL(location.href)
    const aid = url.searchParams.get('alert')
    if (aid) {
      if (state.me.demo) {
        // Keep the destination across reloads and sign-in retries until the user cancels.
        after.current = 'alert'
        open('login')
        return
      }
      clearAlertLink()
      openAlert(state, aid)
    } else if (url.searchParams.get('new') === '1') {
      url.searchParams.delete('new')
      history.replaceState(history.state, '', url)
      open('new')
    } else if (url.searchParams.get('target') === 'telegram') {
      url.searchParams.delete('target')
      history.replaceState(history.state,'',url)
      open('telegram')
    } else if (url.searchParams.get('target') === 'plans') {
      url.searchParams.delete('target')
      history.replaceState(history.state,'',url)
      open('plans')
    } else if (url.searchParams.get('target') === 'party') {
      url.searchParams.delete('target')
      history.replaceState(history.state, '', url)
      go('party')
    } else if (url.searchParams.get('target') === 'partner') {
      url.searchParams.delete('target')
      history.replaceState(history.state, '', url)
      go('party')
      open('partner')
    } else if (url.searchParams.get('target') === 'challenges') {
      url.searchParams.delete('target')
      history.replaceState(history.state, '', url)
      go('goals')
    } else if (url.searchParams.get('auth') === 'register' || url.searchParams.get('auth') === 'login') {
      const target = url.searchParams.get('auth') as 'register' | 'login'
      url.searchParams.delete('auth')
      history.replaceState(history.state, '', url)
      if (state.me.demo) open(target)
    }
  }
  async function boot() {
    try {
      const langReady = ensureLanguage()
      if (isTelegram) {
        const script = document.createElement('script')
        script.src = 'https://telegram.org/js/telegram-web-app.js'
        await new Promise<void>((r) => {
          script.onload = () => r()
          script.onerror = () => r()
          document.head.append(script)
          setTimeout(r, 3500)
        })
        tg()?.ready()
        tg()?.expand()
        const syncTgViewport = () => {
          const h = tg()?.viewportStableHeight || window.innerHeight
          if (h > 0) document.documentElement.style.setProperty('--tg-vh', h + 'px')
        }
        syncTgViewport()
        try {
          tg()?.onEvent?.('viewportChanged', syncTgViewport)
        } catch {}
        if (!localStorage.getItem('ant.theme') && tg()?.colorScheme === 'light') changeTheme('light')
        if (tg()?.initData) {
          const res = await api('auth', { action: 'telegram', init: tg().initData })
          if (res?.token) setBearerToken(String(res.token))
          if (res?.setup) {
            setSetup(res.setup)
            await langReady
            await refresh()
            open('register')
            return
          }
        }
      }
      await langReady
      link(await refresh())
    } catch (e) {
      disconnect(true)
      fail(e)
    }
  }
  useEffect(() => {
    void boot()
    const clock = setInterval(() => {
      if (!document.hidden) time(Date.now() + offset.current)
    }, 60000)
    const poll = () => {
      if (!document.hidden && !mutating.current) refresh().catch(() => disconnect(true))
    }
    const interval = setInterval(poll, 12000)
    const onPrompt = (e: Event) => {
      e.preventDefault()
      earlyPrompt = e
      setInstallPrompt(e)
    }
    const installed = () => {
      earlyPrompt = null
      setInstallPrompt(null)
      hideInstall()
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('online', poll)
    window.addEventListener('appinstalled', installed)
    document.addEventListener('visibilitychange', poll)
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
    return () => {
      clearInterval(clock)
      clearInterval(interval)
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('online', poll)
      window.removeEventListener('appinstalled', installed)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [])
  useEffect(() => {
    if (toast) {
      const h = setTimeout(() => say(''), 3200)
      return () => clearTimeout(h)
    }
  }, [toast])
  useEffect(() => {
    const update = () => {
      const resolved =
        theme === 'auto'
          ? matchMedia('(prefers-color-scheme: light)').matches
            ? 'light'
            : 'dark'
          : theme
      document.documentElement.dataset.theme = resolved
      const chromeColor = resolved === 'light' ? '#f4f5f3' : '#090a0a'
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', chromeColor)
      try {
        tg()?.setHeaderColor?.(chromeColor)
        tg()?.setBackgroundColor?.(chromeColor)
      } catch {}
    }
    update()
    const media = matchMedia('(prefers-color-scheme: light)')
    if (media.addEventListener) media.addEventListener('change', update)
    else media.addListener?.(update)
    return () => {
      if (media.removeEventListener) media.removeEventListener('change', update)
      else media.removeListener?.(update)
    }
  }, [theme])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modal.name || document.querySelector('dialog[open]')) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
      ) {
        return
      }
      if (e.code === 'KeyN') {
        e.preventDefault()
        open('new')
      } else if (e.key === '1') {
        go('home')
      } else if (e.key === '2') {
        go('goals')
      } else if (e.key === '3') {
        go('party')
      } else if (e.key === '4') {
        go('stats')
      } else if (e.key === '/') {
        e.preventDefault()
        const existing = document.querySelector<HTMLInputElement>('.goalTools input[type="search"]')
        if (existing) {
          existing.focus()
        } else {
          go('goals')
          requestAnimationFrame(() => {
            document.querySelector<HTMLInputElement>('.goalTools input[type="search"]')?.focus()
          })
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modal.name])
  useEffect(() => {
    if (!d || d.me.demo) return
    const todayKey = dateKey(now, d.me.reporting)
    const active = d.mine.filter((g) => g.status === 'active').sort((a, b) => a.due - b.due)
    const doneToday = d.mine.some(
      (g) => g.status === 'confirmed' && dateKey(g.acceptedAt ?? g.due, d.me.reporting) === todayKey,
    )
    const streak = d.features?.ff_streaks_v2 && d.streaks ? d.streaks.overall.current : 0
    maybeSendDailyMotivation(
      language,
      d.me.quiet,
      d.me.endQuiet,
      d.me.zone,
      {
        activeCount: active.length,
        pendingReviews: d.reviews.filter((g) => ['submitted','appeal'].includes(g.status)).length,
        streak,
        nextGoalTitle: active[0]?.title,
        doneToday,
      },
      now,
    )
  }, [d?.me.id, d?.me.demo, language])
  useEffect(() => {
    if (!tg()?.BackButton) return
    const back = () => (modal.name ? close() : go('home'))
    const button = tg().BackButton
    if (modal.name || page !== 'home') button.show()
    else button.hide()
    button.onClick(back)
    return () => button.offClick(back)
  }, [page, modal.name, d?.me.id])
  const run: Run = async (b, msg, stay) => {
    if (mutating.current) return
    const body = JSON.stringify(b)
    if (retry.current.body !== body) retry.current = { body, key: uid() }
    const hadAccount = Boolean(ref.current && !ref.current.me.demo)
    mutating.current = true
    wait(true)
    err('')
    try {
      const result = await api('do', b, retry.current.key)
      await refresh()
      bumpAdmin((n) => n + 1)
      retry.current = { body: '', key: '' }
      if (!stay) close()
      if (msg) {
        const isCompletion = [
          'selfVerify',
          'submit',
          'review',
          'create',
          'challengeCheckin',
          'groupCommitSubmit',
          'groupCommitCreate',
        ].includes(String(b.action || ''))
        setToastKind(isCompletion ? 'success' : 'default')
        say(msg)
      }
      try {
        tg()?.HapticFeedback?.notificationOccurred('success')
      } catch {}
      return result.created || 'ok'
    } catch (e) {
      fail(e)
      const next = await refresh().catch(() => {
        disconnect(true)
        return undefined
      })
      if (hadAccount && next?.me.demo) {
        setAuthTitle('login')
        show({ name: 'login', id: '' })
      }
      return
    } finally {
      mutating.current = false
      wait(false)
    }
  }
  const authDone = async (registered: boolean) => {
    const previous = ref.current?.me.id
    stateEtag.current = ''
    const state = await refresh()
    const resume = after.current
    after.current = ''
    say(tr('Вы вошли в ANT'))
    setSetup('')
    go('home')
    if ((resume === 'new' || resume === 'editDraft') && previous) {
      const draft = localStorage.getItem('draft-' + previous)
      if (draft) {
        localStorage.setItem('draft-' + state.me.id, draft)
        if (resume === 'new') sessionStorage.setItem('resume', state.me.id)
        localStorage.removeItem('draft-' + previous)
      }
      open('new')
    } else if (resume === 'plans') open('plans')
    else if (resume === 'telegram') open('telegram')
    else if (resume === 'party') go('party')
    else link(state)
    if (registered && !state.me.demo) {
      try { localStorage.setItem('ant.push.onboarding.' + state.me.id, 'pending') } catch {}
      setPendingPushUser(state.me.id)
    }
  }
  async function logout() {
    try {
      if (ref.current) localStorage.removeItem('draft-' + ref.current.me.id)
      await api('auth', { action: 'logout' })
      setBearerToken('')
      stateEtag.current = ''
      history.replaceState(null, '', '/')
      go('home')
      await refresh()
      open('login')
    } catch (e) {
      fail(e)
    }
  }
  if (!d)
    return (
      <main className="splash stack">
        <img src="/ant.svg" width="115" height="26" alt="ANT" />
        {offline ? (
          <>
            <p>{tr(error)}</p>
            <button
              className="secondary"
              onClick={() => {
                disconnect(false)
                void boot()
              }}
            >
              {tr('Повторить')}
            </button>
          </>
        ) : (
          <span role="status" className="loader" aria-label={tr('Загрузка')} />
        )}
      </main>
    )
  const u = d.me,
    { name, id } = modal,
    all = [...d.mine, ...d.reviews],
    g = all.find((a) => a.id === id)
  const props: Props = { d, open, run, go, now }
  const links = pages.map(([p, label, Icon]) => (
    <button key={p} onClick={() => go(p)} aria-current={page === p ? 'page' : undefined}>
      <Icon />
      {tr(label)}
    </button>
  ))
  const errorBox = error && (
    <div className="error" role="alert">
      {tr(error)}
      <button aria-label={tr('Скрыть ошибку')} onClick={() => err('')}>
        <X size={18} />
      </button>
    </div>
  )
  const back = ['submit', 'appeal', 'inviteFriend'].includes(name) ? () => open('detail', id) : undefined
  return (
    <>
      <header>
        <div className="wrap topbar">
          <button className="logo" onClick={() => go('home')} aria-label={tr('ANT — Главная')}>
            <img src="/ant.svg" width="111" height="26" alt="ANT" />
          </button>
          <nav className="desktop">{links}</nav>
          <div className="userBlock">
            <LanguagePicker compact />
            <button
              className="icon installIcon"
              title={tr('Установить ANT')}
              aria-label={tr('Установить ANT')}
              onClick={() => open('install')}
            >
              <Download />
            </button>
            <button
              className="icon bell"
              aria-label={tr('Уведомления')}
              onClick={() => open('notifications')}
            >
              <Bell />
              {d.alerts.some((a) => !a.read) && <i />}
            </button>
            <button
              className="user"
              aria-label={tr('Профиль') + ' · ' + u.name + (u.demo ? ' ' + tr('Деморежим') : '')}
              onClick={() => open('profile')}
            >
              <Avatar a={u} size={39} />
              <span>
                {u.name}
                {u.demo && <small>{tr('Деморежим')}</small>}
              </span>
              <ChevronDown size={16} />
            </button>
          </div>
        </div>
      </header>
      <main className="wrap">
        {offline && (
          <button className="error" onClick={() => refresh().catch(fail)}>
            {tr('Связь потеряна. Обновить данные')} <RefreshCw size={18} />
          </button>
        )}
        {install && (
          <div className="installTip">
            <button onClick={() => open('install')}>
              <Smartphone />
              <span>
                <b>{tr('ANT на главном экране')}</b>
                <small>
                  {ios
                    ? tr('Safari → Поделиться → На экран Домой')
                    : android
                      ? tr('Chrome → ⋮ → Установить и создать ярлык')
                      : tr('Как установить на телефон')}
                </small>
              </span>
              <ChevronRight size={16} />
            </button>
            <button aria-label={tr('Скрыть подсказку')} className="icon" onClick={hideInstall}>
              <X size={18} />
            </button>
          </div>
        )}
        {page === 'home' ? (
          <Home {...props} />
        ) : page === 'goals' ? (
          <Goals {...props} />
        ) : page === 'party' ? (
          <Party {...props} />
        ) : page === 'stats' ? (
          <Statistics {...props} />
        ) : u.admin ? (
          <Suspense fallback={<p>{tr('Загрузка очереди…')}</p>}>
            <Admin props={props} fail={fail} rev={adminRev} />
          </Suspense>
        ) : null}
        <footer>
          <img src="/ant.svg" width="58" height="13" alt="ANT" />
          <a className="textBtn" href="/about">
            {tr('О проекте')}
          </a>
          <button className="textBtn" onClick={() => open('install')}>
            <Smartphone size={16} />
            {tr('На главный экран')}
          </button>
          {u.demo && (
            <button className="textBtn" onClick={() => open('login')}>
              {tr('Войти в ANT')} <ArrowUpRight size={16} />
            </button>
          )}
        </footer>
      </main>
      <nav className="mobile">
        {links.slice(0, 2)}
        <button onClick={() => open('new')} aria-label={tr('Новое обязательство')} className="createBtn">
          <Plus />
        </button>
        {links.slice(2)}
      </nav>
      {name && (
        <Sheet
          custom={name === 'new'}
          className={['login', 'register'].includes(name) ? 'authDialog' : name === 'pushOnboarding' ? 'pushOnboardingDialog' : undefined}
          key={(['login', 'register'].includes(name) ? 'auth' : name) + id}
          title={
            ['login', 'register'].includes(name)
              ? tr(titles[authTitle])
              : titles[name]
                ? tr(titles[name])
                : tr('Приглашение')
          }
          close={close}
          back={back}
        >
          <Suspense
            fallback={
              name === 'new' ? null : (
                <span role="status" className="loader" aria-label={tr('Загрузка')} />
              )
            }
          >
            {name==='telegram' && <TelegramSettings props={props} signIn={()=>{after.current='telegram';open('login')}}/>}
            {name==='plans' && <Plans props={props} initial={id} register={()=>{after.current='plans';open('register')}}/>}
            {(name==='insights'||name==='teamInsights') && <Insights props={props} team={name==='teamInsights'} />}
            {name === 'profile' && (
              <Profile
                showFriends={id==='friends'}
                props={props}
                logout={logout}
                theme={theme}
                setTheme={(x) => {
                  changeTheme(x)
                  localStorage.setItem('ant.theme', x)
                }}
              />
            )}
            {name === 'install' && (
              <Installation
                prompt={installPrompt}
                close={close}
                onPromptUsed={() => {
                  earlyPrompt = null
                  setInstallPrompt(null)
                }}
              />
            )}
            {name === 'access' && (
              <>
                <p>
                  {tr(
                    'Сейчас открыт пример пати. Войдите или создайте профиль, чтобы пригласить реальных участников.',
                  )}
                </p>
                <button className="primary" onClick={() => open('register')}>
                  {tr('Создать профиль')}
                </button>
                <button className="secondary" onClick={() => open('login')}>
                  {tr('Войти')}
                </button>
              </>
            )}
            {['register', 'login'].includes(name) && (
              <Auth
                start={name}
                init={setup}
                d={d}
                finish={authDone}
                fail={fail}
                onMode={(reg) => setAuthTitle(reg ? 'register' : 'login')}
              />
            )}
            {name === 'new' && (
              <Create
                props={props}
                base={g}
                close={close}
                busy={busy}
                error={tr(error)}
                clearError={() => err('')}
                sign={(fromPledge) => {
                  after.current = fromPledge ? 'editDraft' : 'new'
                  open('register')
                }}
              />
            )}
            {name === 'detail' &&
              (g ? (
                <Detail props={props} g={g} />
              ) : (
                <p>{tr('Это назначение закрыто или недоступно.')}</p>
              ))}
            {name === 'case' &&
              (caseData ? <Detail props={props} g={caseData} admin /> : <p>{tr('Загрузка дела…')}</p>)}
            {name === 'submit' && u.demo && (
              <p className="notice">
                {tr(
                  'Деморежим. Используйте только тестовые файлы. Отчёт останется в примере и не попадёт к реальному проверяющему.',
                )}
              </p>
            )}
            {['appeal', 'submit'].includes(name) &&
              (g ? (
                <Report g={g} appeal={name === 'appeal'} run={run} fail={fail} open={open} />
              ) : (
                <p>{tr('Это обязательство недоступно.')}</p>
              ))}
            {name === 'pushOnboarding' && <PushOnboarding close={close} />}
            {name === 'notifications' && (
              <>
                <button className="secondary wide" type="button" onClick={()=>open('telegram')}>{tr('Уведомления Telegram')}{u.bot?' ✓':''}</button>
                {!isPushEnabled() && (
                  <button type="button" className="secondary wide" onClick={() => open('pushOnboarding')}>
                    <Bell size={17} />
                    {tr('Включить push-уведомления')}
                  </button>
                )}
                {d.alerts.length ? (
                  <>
                    <button
                      className="textBtn"
                      onClick={() => run({ action: 'read' }, tr('Уведомления прочитаны'), true)}
                    >
                      {tr('Прочитать все')} <Check size={18} />
                    </button>
                    {d.alerts.map((a) => (
                      <button
                        key={a.id}
                        className="row lined"
                        onClick={async () => {
                          const ok = await run({ action: 'read', id: a.id }, '', true)
                          if (ok && ref.current) openAlert(ref.current, a.id)
                        }}
                      >
                        <Bell className={a.read ? '' : 'accent'} size={19} />
                        <span className="grow">
                          {systemText(a.body)}
                          <small>{fmt(a.at, u.zone)}</small>
                        </span>
                        {(a.target || a.category === 'reports' || a.groupKey?.startsWith('weekly:')) && (
                          <ChevronRight size={18} />
                        )}
                      </button>
                    ))}
                  </>
                ) : (
                  <p>{tr('Новых уведомлений нет.')}</p>
                )}
              </>
            )}
            {name === 'members' && d.team && <Members props={props} />}
            {name === 'groupNew' && d.team && <GroupCommitmentCreate props={props} close={close} />}
            {name === 'challengeNew' && <ChallengeCreate props={props} close={close} team={id==='party'} />}
            {name === 'partner' && <PartnerCard props={props} />}
            {name === 'weeklyReport' && <WeeklyReportModal props={props} />}
            {name === 'partyCreate' && (
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (busy) return
                  void run(
                    { action: 'party', name: new FormData(e.currentTarget).get('name') },
                    tr('Пати создана'),
                    true,
                  ).then((ok) => {
                    if (ok) open('inviteTeam')
                  })
                }}
              >
                <label>
                  {tr('Название')}
                  <input name="name" maxLength={48} required placeholder={tr('Делаем вместе')} />
                </label>
                <p>
                  {d.features?.ff_party_v2
                    ? tr(
                        'От 2 до 8 участников. Доказательства видит только проверяющий и администратор.',
                      )
                    : tr('До 10 участников. Доказательства видит только проверяющий и администратор.')}
                </p>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <button type="submit" className="primary grow" disabled={busy}>
                    {tr('Создать пати')}
                  </button>
                  <button type="button" className="secondary" disabled={busy} onClick={close}>
                    {tr('Отмена')}
                  </button>
                </div>
              </form>
            )}
            {name === 'regenerate' && (
              <button
                className="primary"
                onClick={() =>
                  run({ action: 'regenerate' }, tr('Ссылка создана'), true).then((ok) => {
                    if (ok) open('inviteTeam')
                  })
                }
              >
                {tr('Создать ссылку')}
              </button>
            )}
            {name === 'inviteFriend' &&
              (g?.invite ? (
                <Invite code={g.invite} kind="verify" d={d} fail={fail} />
              ) : (
                <p>{tr('Ссылка отозвана или срок приглашения истёк.')}</p>
              ))}
            {name === 'inviteTeam' &&
              (d.team?.code ? (
                <Invite code={d.team.code} kind="party" d={d} fail={fail} />
              ) : (
                <p>{tr('Ссылка отозвана или срок приглашения истёк.')}</p>
              ))}
            {name === 'join' &&
              (d.pending ? (
                <>
                  <h3>{d.pending.name}</h3>
                  <p>
                    {d.pending.terms ||
                      (d.pending.kind === 'user_friend'
                        ? tr('Добавить участника в список друзей и открыть совместную поддержку?')
                        : d.pending.kind === 'partner'
                          ? tr('Принять приглашение стать партнёрами ответственности?')
                          : d.pending.kind === 'group_commitment'
                            ? tr('Вступить в пати и перейти к групповому обязательству?')
                            : d.pending.kind === 'challenge'
                              ? tr('Присоединиться к челленджу и начать отмечать прогресс?')
                              : tr(
                                  'Вступить в эту пати? Участники увидят ваше имя. Ваши цели останутся скрытыми, пока вы сами не опубликуете прогресс.',
                                ))}
                  </p>
                  {d.pending.kind === 'friend' && (
                    <p>
                      {tr(
                        'Подтвердите готовность проверить отчёт в течение суток. Сообщите автору свой код',
                      )}{' '}
                      {u.id.slice(-6)} {tr('для сверки.')}
                    </p>
                  )}
                  <button
                    className="primary"
                    onClick={async () => {
                      const k = d.pending?.kind
                      const codeVal = d.pending?.code
                      if (k === 'user_friend') {
                        const ok = await run(
                          { action: 'inviteAccept', code: codeVal },
                          tr('Приглашение принято'),
                        )
                        if (ok) open('profile')
                        return
                      }
                      if (k === 'partner' || k === 'group_commitment' || k === 'challenge') {
                        const ok = await run(
                          { action: 'inviteAccept', code: codeVal },
                          k === 'partner'
                            ? tr('Партнёр назначен')
                            : k === 'challenge'
                              ? tr('Вы вступили в челлендж')
                              : tr('Вы вступили в групповое обязательство'),
                        )
                        if (ok) go(k === 'challenge' ? 'goals' : 'party')
                        return
                      }
                      const ok = await run(
                        { action: 'enter', code: codeVal },
                        k === 'friend' ? tr('Ожидаем подтверждения автора') : tr('Вы вступили в пати'),
                      )
                      if (ok) go('party')
                    }}
                  >
                    {d.pending.kind === 'user_friend'
                      ? tr('Принять приглашение')
                      : d.pending.kind === 'partner'
                        ? tr('Стать партнёром')
                        : d.pending.kind === 'group_commitment'
                          ? tr('Принять и перейти')
                          : d.pending.kind === 'challenge'
                            ? tr('Участвовать')
                            : d.pending.kind === 'friend'
                              ? tr('Согласен проверить')
                              : tr('Вступить')}
                  </button>
                </>
              ) : (
                <p>{tr('Ссылка отозвана или срок приглашения истёк.')}</p>
              ))}
            {name === 'delete' && (
              <>
                <p>
                  {tr(
                    'Цели, профиль и материалы будут удалены, авторы смогут выбрать другого друга для бесплатных целей. Если вы владелец пати, она будет закрыта. Отменить это действие нельзя.',
                  )}
                </p>
                <button
                  className="secondary danger"
                  onClick={() => {
                    localStorage.removeItem('draft-' + u.id)
                    void run({ action: 'delete', accept: true }, tr('Профиль удалён')).then((ok) => {
                      if (ok) go('home')
                    })
                  }}
                >
                  {tr('Удалить безвозвратно')}
                </button>
                <button className="textBtn" onClick={close}>
                  {tr('Назад')}
                </button>
              </>
            )}
          </Suspense>
          {name !== 'new' && errorBox}
          {name !== 'new' && busy && <div className="busy">{tr('Сохранение…')}</div>}
          {name !== 'new' && toast && !error && (
            <div
              className={'inlineToast' + (toastKind === 'success' ? ' toastSuccess' : '')}
              role="status"
            >
              {toastKind === 'success' && <Check size={16} />}
              {toast}
            </div>
          )}
        </Sheet>
      )}
      {!name && !d.me.demo && d.features?.ff_streaks_v2 && d.streaks?.overall.pendingMilestone && (
        <Suspense fallback={null}>
          <MilestoneCelebration props={props} />
        </Suspense>
      )}
      {!name &&
        (errorBox ||
          (toast && (
            <div className={'toast' + (toastKind === 'success' ? ' toastSuccess' : '')} role="status">
              <span className="toastIcon" aria-hidden="true">
                <Check size={16} />
              </span>
              {toast}
            </div>
          )))}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
