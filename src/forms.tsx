import {wordCount} from '../shared'
import { PledgeDetailCard } from './pledge'
import { tr, systemText, useLanguage } from './language'
import { scheduleLabel } from './language'
import { useState, useEffect, useMemo, type FormEvent } from 'react'
import { Repeat2, Check, Copy, Send, Trash2, Download, Eye, EyeOff } from 'lucide-react'
import {
  AntArrowUpRight as ArrowUpRight,
  AntDocument as FileText,
  AntAdd as Plus,
  AntAttachment as Paperclip,
  AntShare as Share2,
  AntShield as ShieldCheck,
} from './ant-icons'
import { pickMotivationalPhrase } from './push'
import {
  day,
  proofs,
  states,
  inviteUntil,
  isOpen,
  type Data,
  type VisibleGoal,
  type Submission,
  type Terms,
  type FileInfo,
} from '../shared'
import { api, localZone, getZones, joinCode, ios, android, tg, setBearerToken } from './api'
import {
  Avatar,
  fmt,
  Mode as ModeBadge,
  TimerText,
  useClock,
  type Props,
  type Open,
  type Run,
} from './ui'
export function SelectZone({ value, set }: { value: string; set: (v: string) => void }) {
  const zoneList = useMemo(() => getZones(), [])
  return (
    <label>
      {tr('Часовой пояс')}
      <select value={value} onChange={(e) => set(e.target.value)}>
        {zoneList.map((z) => (
          <option key={z}>{z}</option>
        ))}
      </select>
    </label>
  )
}
export function Policy() {
  return (
    <details>
      <summary>{tr('Условия пилота и приватность')}</summary>
      <div className="stack smallPrint">
        <p>
          {tr(
            'ANT для совершеннолетних. Можно начать бесплатно. Сумма добровольная, деньги переводятся вне ANT. Чек видят отправитель и получатель, для фонда — отправитель и администратор. Скройте лишние данные.',
          )}
        </p>
        <p>
          {tr(
            'Для участия сохраняются ваше имя, логин или идентификатор Telegram, настройки, цели, сроки, файлы и история решений. В пати попадают только разрешённые вами название и статус. Друг, которому вы отправите приглашение, увидит условия. Назначенный проверяющий и администратор получают доступ к отчёту.',
          )}
        </p>
        <p>
          {tr(
            'Не передавайте чужие персональные данные и конфиденциальные документы. По внешним ссылкам действуют правила сторонних сайтов. При пропуске срока на апелляцию есть 48 часов. Цели и апелляции проверяет выбранный друг.',
          )}
        </p>
        <p>
          {tr(
            'После закрытия отчёты хранятся 30 суток, журнал действий — 90 суток. Профиль и материалы можно удалить через настройки. Для статистики пилота учитываются события использования без текста целей и файлов.',
          )}
        </p>
      </div>
    </details>
  )
}
export function Auth({
  start,
  init,
  d,
  finish,
  fail,
  onMode,
}: {
  start: string
  init?: string
  d?: Data
  finish: (registered: boolean) => Promise<void>
  fail: (e: unknown) => void
  onMode?: (register: boolean) => void
}) {
  const language = useLanguage()
  const [register, setRegister] = useState(start !== 'login'),
    [zone, setZone] = useState(localZone),
    [busy, setBusy] = useState(false),
    [showPw, setShowPw] = useState(false),
    [pwLen, setPwLen] = useState(0),
    [socialHint, setSocialHint] = useState('')
  const hasTgInit = Boolean(tg()?.initData)
  const botName = d?.botName
  const googleClientId = d?.googleClientId
  const phrase = useMemo(() => pickMotivationalPhrase(language), [language])
  useEffect(() => {
    if (register) api('do', { action: 'analytics', name: 'onboarding_started' }).catch(() => {})
  }, [register])
  async function telegramAuth() {
    if (hasTgInit) {
      setBusy(true)
      setSocialHint('')
      try {
        const res = await api<{ registered?: boolean; token?: string }>('auth', {
          action: 'telegram',
          init: tg().initData,
          zone,
          accept: true,
          preference:'social',
          obstacle: 'Не хочу отвечать',
          name: init || 'Участник',
          source: joinCode() ? 'invite' : 'telegram',
        })
        if (res.token) setBearerToken(res.token)
        await finish(res.registered === true)
      } catch (e) {
        fail(e)
      } finally {
        setBusy(false)
      }
      return
    }
    if (botName) {
      window.open('https://t.me/' + botName + '?start=ant', '_blank', 'noopener,noreferrer')
      setSocialHint(tr('Откройте бота в Telegram и нажмите «Открыть ANT» для входа без пароля.'))
      return
    }
    setSocialHint(
      tr('Войдите по логину. Уведомления Telegram можно подключить в профиле.'),
    )
  }
  function googleNotice() {
    if (googleClientId) {
      setSocialHint(
        tr('Google OAuth настроен: на HTTPS-домене завершите привязку через Google Cloud Console.'),
      )
      return
    }
    setSocialHint(
      tr(
        'Вход через Google подключится после добавления GOOGLE_CLIENT_ID в настройки сервера или Vercel.',
      ),
    )
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    const data = Object.fromEntries(new FormData(e.currentTarget))
    try {
      const res = await api<{ registered?: boolean; token?: string }>('auth', {
        ...data,
        init: init ? tg()?.initData : undefined,
        action: register ? 'register' : 'login',
        zone,
        accept: !!data.accept,
        source: joinCode() ? 'invite' : 'web',
      })
      if (res.token) setBearerToken(res.token)
      await finish(res.registered === true)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="stack authForm">
      <div className="authHero">
        <div className="authHeroTop">
          <img src="/ant.svg" width="66" height="15" alt="ANT" className="authBrand" />
          <span className="authBadge">
            <ShieldCheck size={13} aria-hidden />
            {tr('Без автосписаний')}
          </span>
        </div>
        <h3>
          {init
            ? tr('Завершите настройку профиля')
            : register
              ? tr('Создайте аккаунт ANT')
              : tr('С возвращением')}
        </h3>
        <p>
          {init
            ? tr('Укажите имя и часовой пояс. Уведомления можно подключить в профиле.')
            : register
              ? tr('Фиксируйте обещания со сроком и держите ритм в одиночку или с друзьями.')
              : tr('Войдите, чтобы продолжить серию и проверить цели команды.')}
        </p>
      </div>
      {!init && (
        <>
          <div className="authSegment" role="tablist" aria-label={tr('Вход и регистрация')}>
            <button
              type="button"
              role="tab"
              aria-selected={!register}
              className={!register ? 'selected' : ''}
              onClick={() => {
                setRegister(false)
                setSocialHint('')
                onMode?.(false)
              }}
            >
              {tr('Вход')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={register}
              className={register ? 'selected' : ''}
              onClick={() => {
                setRegister(true)
                setSocialHint('')
                onMode?.(true)
              }}
            >
              {tr('Регистрация')}
            </button>
          </div>
          <div className="authSocialRow">
            <button
              type="button"
              className="socialBtn socialTg"
              disabled={busy}
              onClick={() => void telegramAuth()}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
                <path
                  d="M21.4 4.3 2.9 11.4c-.7.3-.7 1.3 0 1.6l4.7 1.5 1.8 5.6c.2.6 1 .7 1.4.2l2.6-2.9 4.9 3.6c.5.4 1.3.1 1.4-.5L22.9 5.6c.2-.9-.6-1.6-1.5-1.3Z"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                />
                <path
                  d="M8 14.5 18.6 7.8"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
              <span>Telegram</span>
            </button>
            <button
              type="button"
              className="socialBtn socialGoogle"
              disabled={busy}
              onClick={googleNotice}
            >
              <svg viewBox="0 0 24 24" width="17" height="17" fill="none" aria-hidden="true">
                <path
                  d="M21 12.2c0-.7-.1-1.3-.2-1.9H12v3.7h5c-.2 1.2-.9 2.2-1.9 2.9v2.4h3.1c1.8-1.7 2.8-4.1 2.8-7.1Z"
                  fill="currentColor"
                />
                <path
                  d="M12 21.5c2.5 0 4.7-.8 6.2-2.2l-3.1-2.4c-.8.6-1.9.9-3.1.9-2.4 0-4.4-1.6-5.2-3.8H3.6v2.5C5.1 19.5 8.3 21.5 12 21.5Z"
                  fill="currentColor"
                  fillOpacity="0.72"
                />
                <path
                  d="M6.8 14a5.6 5.6 0 0 1 0-4V7.5H3.6a9.5 9.5 0 0 0 0 9L6.8 14Z"
                  fill="currentColor"
                  fillOpacity="0.52"
                />
                <path
                  d="M12 6.2c1.4 0 2.6.5 3.6 1.4l2.7-2.7C16.7 3.4 14.5 2.5 12 2.5c-3.7 0-6.9 2-8.4 5l3.2 2.5c.8-2.2 2.8-3.8 5.2-3.8Z"
                  fill="currentColor"
                  fillOpacity="0.86"
                />
              </svg>
              <span>Google</span>
            </button>
          </div>
          {socialHint && (
            <p className="authNote" role="status">
              {socialHint}
            </p>
          )}
          <div className="authDivider" aria-hidden="true">
            <span>{tr('или по логину')}</span>
          </div>
        </>
      )}
      {register && (
        <label>
          {tr('Как вас зовут?')}
          <input
            name="name"
            required
            maxLength={40}
            defaultValue={init || ''}
            autoComplete="given-name"
            placeholder={tr('Ваше имя')}
          />
        </label>
      )}
      {!init && (
        <>
          <label>
            {tr('Логин')}
            <input
              name="login"
              required
              minLength={3}
              maxLength={32}
              pattern="[a-zA-Z0-9_]{3,32}"
              title={tr('От 3 до 32 символов — латиница, цифры и нижнее подчёркивание')}
              autoCapitalize="none"
              autoComplete="username"
              placeholder={tr('Латиница, цифры или _')}
            />
          </label>
          <label>
            {tr('Пароль')}
            <span className="pwWrap">
              <input
                name="password"
                type={showPw ? 'text' : 'password'}
                required
                autoComplete={register ? 'new-password' : 'current-password'}
                minLength={8}
                maxLength={128}
                placeholder={tr('Минимум 8 символов')}
                onChange={(e) => setPwLen(e.target.value.length)}
              />
              <button
                type="button"
                className="pwToggle"
                aria-label={showPw ? tr('Скрыть пароль') : tr('Показать пароль')}
                onClick={() => setShowPw((v) => !v)}
              >
                {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </span>
            {register && (
              <span className={'pwHint' + (pwLen >= 8 ? ' ok' : '')}>
                {pwLen >= 8 && <Check size={13} aria-hidden />}
                {tr('Минимум 8 символов')} ({Math.min(pwLen, 8)}/8)
              </span>
            )}
          </label>
        </>
      )}
      {register && (
        <>
          <div className="authGrid">
            <label>
              {tr('Что чаще мешает?')}
              <select
                name="obstacle"
              >
                {[
                  'Не хочу отвечать',
                  'Забываю',
                  'Не хватает времени',
                  'Не хватает поддержки',
                  'Откладываю до последнего',
                ].map((v) => (
                  <option key={v} value={v}>
                    {tr(v)}
                  </option>
                ))}
              </select>
            </label>
            <input type="hidden" name="preference" value="social"/>
          </div>
          <SelectZone value={zone} set={setZone} />
          <Policy />
          <label className="check">
            <input type="checkbox" required name="accept" />
            {tr('Мне есть 18 лет. Я принимаю условия пилота и ознакомился с политикой приватности.')}
          </label>
        </>
      )}
      <button type="submit" className="primary wide authSubmit" disabled={busy}>
        {busy ? tr('Подождите…') : register ? tr('Начать') : tr('Войти')} <ArrowUpRight />
      </button>
      <p className="authQuote">{phrase}</p>
    </form>
  )
}
function Details({ x }: { x: Terms }) {
  return (
    <div className="facts">
      <div>
        <span>{tr('Срок')}</span>
        <b>
          {fmt(x.due, x.zone)} · {x.zone}
        </b>
      </div>
      <div>
        <span>{tr('Доказательство')}</span>
        <b>{tr(proofs[x.proof])}</b>
      </div>
      <div>
        <span>{tr('Режим')}</span>
        <b>{x.mode === 'free' ? tr('Самостоятельно') : tr('С другом')}</b>
      </div>
    </div>
  )
}
export function Report({
  g,
  appeal,
  run,
  fail,
  open,
}: {
  g: VisibleGoal
  appeal: boolean
  run: Run
  fail: (e: unknown) => void
  open: Open
}) {
  const auto=!appeal && !!g.autoWords
  const [files, setFiles] = useState<FileInfo[]>([]),
    [busy, setBusy] = useState(false),
    [text, setText] = useState(''),
    [links, setLinks] = useState('')
  async function upload(list: FileList | null) {
    if (!list?.length) return
    if (files.length + list.length > 3) return fail(tr('Не более трёх файлов'))
    setBusy(true)
    try {
      for (const f of Array.from(list)) {
        if (f.size > 10485760) throw Error(tr('Файл больше 10 МБ'))
        const file = await api<FileInfo>('upload', f)
        setFiles((old) => [...old, file])
      }
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  const send = async (e: FormEvent) => {
    e.preventDefault()
    const report = {
      files: files.map((f) => f.id),
      text,
      links: links.trim().split(/\s+/).filter(Boolean),
    }
    if (report.links.length > 3 || report.links.some((u) => !/^https:\/\//i.test(u)))
      return fail(tr('Укажите до трёх HTTPS-ссылок'))
    if (
      !appeal &&
      ((g.proof === 'photo' && !files.some((f) => f.type.startsWith('image/'))) ||
        (g.proof === 'pdf' && !files.some((f) => f.type === 'application/pdf')))
    )
      return fail(tr('Прикрепите') + ' ' + tr(proofs[g.proof]).toLowerCase())
    const result = await run(
      { action: appeal ? 'appeal' : 'submit', id: g.id, version: g.version, report },
      appeal ? tr('Апелляция подана') : auto?tr('Объём текста подтверждён'):tr('Отчёт отправлен'),
      true,
    )
    if (result) open('detail', g.id)
  }
  return (
    <form className="stack" onSubmit={send}>
      <h3>{g.title}</h3>
      <p>{g.result}</p>
      <p className="notice">
        <FileText size={18} />
        {appeal
          ? tr('Объясните, почему решение нужно пересмотреть.')
          : tr(proofs[g.proof]) + ' · ' + fmt(g.due, g.zone)}
      </p>
      <label>
        {appeal ? tr('Причина апелляции') : g.proof === 'text' ? tr('Ваш результат') : tr('Комментарий')}
        <textarea
          rows={4}
          required={appeal || g.proof === 'text'}
          minLength={appeal ? 3 : 1}
          maxLength={4000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={appeal ? tr('Что произошло?') : tr('Опишите результат')}
        />
      </label>
      {auto ? <p role="status">{tr('Слов в отчёте')} · {wordCount(text)} / {g.autoWords}</p>:<>
      <label>
        {tr('Ссылки')}
        <textarea
          rows={2}
          value={links}
          onChange={(e) => setLinks(e.target.value)}
          placeholder="https://…"
          required={!appeal && g.proof === 'link'}
        />
      </label>
      <label className="upload">
        <Paperclip size={20} />
        {busy ? tr('Загрузка…') : tr('Прикрепить фото или PDF')}
        <input
          type="file"
          multiple
          disabled={busy}
          accept="image/jpeg,image/webp,image/png,application/pdf"
          onChange={(e) => {
            void upload(e.target.files)
            e.target.value = ''
          }}
        />
      </label>
      <small>{tr('До трёх файлов по 10 МБ. Загрузка должна завершиться до отправки.')}</small>
      {files.map((f) => (
        <div className="row" key={f.id}>
          <span>{f.name}</span>
          <button
            type="button"
            aria-label={tr('Убрать файл')}
            className="icon"
            onClick={() => setFiles(files.filter((a) => a !== f))}
          >
            <Trash2 size={18} />
          </button>
        </div>
      ))}
      </>}
      <button className="primary wide" disabled={busy||auto&&wordCount(text)<g.autoWords!}>
        {appeal ? tr('Подать апелляцию') : tr('Отправить отчёт')}
        <ArrowUpRight />
      </button>
    </form>
  )
}
export function Evidence({ r, zone, title }: { r: Submission; zone: string; title: string }) {
  return (
    <div className="panel pad stack">
      <b>
        {title} · {fmt(r.at, zone)}
      </b>
      {r.text && <p className="preserve">{r.text}</p>}
      {r.links.map((l, i) => (
        <a key={i} className="anchor" href={l} target="_blank" rel="noopener noreferrer">
          {l} ↗
        </a>
      ))}
      {r.files.map((f) => (
        <a className="anchor" key={f.id} target="_blank" rel="noopener" href={'/api/file/' + f.id}>
          {f.type.startsWith('image/') && (
            <img
              alt={tr('Приложенное фото')}
              className="evidenceImg"
              loading="lazy"
              decoding="async"
              src={'/api/file/' + f.id}
            />
          )}
          {f.name} ↗
        </a>
      ))}
    </div>
  )
}
export function Detail({ props, g, admin = false }: { props: Props; g: VisibleGoal; admin?: boolean }) {
  const { d, now, open, run } = props
  const [targetFriend,setTargetFriend]=useState('')
  const financial=g.commitmentMode==='financial'
  const [agreeLoss,setAgreeLoss]=useState(false)
  const tickNow = useClock(g.status === 'active')
  const currentNow = g.status === 'active' ? tickNow : now
  const [confirm, ask] = useState(''),
    [reason, setReason] = useState(''),
    [reasonErr, setReasonErr] = useState('')
  const askCmd = (cmd: string) => {
    setReason('')
    setReasonErr('')
    ask(cmd)
  }
  const own = g.owner === d.me.id,
    peer = g.friend === d.me.id
  const active = isOpen(g),
    last = g.submissions.at(-1)
  const savePrivacy = (field: 'hideTitle' | 'hideFailure', value: boolean) =>
    run(
      { action: 'goalPrivacy', id: g.id, version: g.version, privacy: { [field]: value } },
      tr('Изменения сохранены'),
      true,
    )
  const act = (action: string, more = {}) => {
    if (['void', 'fraud'].includes(action) && reason.trim().length < 3) {
      setReasonErr(tr('Укажите причину не менее трёх символов'))
      return Promise.resolve(undefined)
    }
    setReasonErr('')
    return run({ id: g.id, version: g.version, action, reason, ...more }, tr('Изменения сохранены'))
  }
  const review = (decision: string) => {
    const needsReason =
      decision === 'doubt' || decision === 'no' || decision === 'update' || g.status === 'appeal'
    if (needsReason && reason.trim().length < 3) {
      setReasonErr(tr('Укажите причину не менее трёх символов'))
      return Promise.resolve(undefined)
    }
    setReasonErr('')
    return act(g.status === 'appeal' ? 'resolve' : 'review', {
      decision,
      ...(decision === 'yes' && reason.trim() ? { comment: reason.trim() } : {}),
    })
  }
  const commands: Record<string, [string, string]> = {
    selfVerify: [
      tr('Подтвердить выполнение?'),
      tr('После подтверждения действие нельзя отменить. Вы можете добавить необязательный комментарий.'),
    ],
    stopRepeat: [
      tr('Остановить повторы?'),
      tr('Следующие задачи не появятся. Текущая задача и история сохранятся.'),
    ],
    pause: [
      tr('Пауза на 24 часа'),
      tr(
        'Дедлайн сдвинется ровно на сутки. Во время паузы нельзя отправить отчёт. Досрочно завершить паузу нельзя.',
      ),
    ],
    cancel: g.nextDue
      ? [
          tr('Отменить только этот раз?'),
          tr('Результат попадёт в статистику. Следующие повторы сохранятся.'),
        ]
      : [tr('Отменить обязательство?'), tr('Оно останется в истории и повлияет на статистику.')],
    decline: [tr('Отказаться от проверки?'),financial?tr('Перевод не потребуется'):tr('Автор сможет выбрать другого друга.')],
    renew: [tr('Заменить приглашение?'), tr('Старая ссылка перестанет работать.')],
    void: [tr('Аннулировать из-за сбоя?'), tr('Обязательство будет исключено из статистики.')],
    fraud: [tr('Подтвердить нарушение?'), tr('У автора будет 48 часов на апелляцию.')],
  }
  if (confirm)
    return (
      <>
        <h3>{commands[confirm][0]}</h3>
        <p>{commands[confirm][1]}</p>
        {['void', 'fraud', 'selfVerify'].includes(confirm) && (
          <label>
            {confirm === 'selfVerify' ? tr('Комментарий (необязательно)') : tr('Причина')}
            <textarea
              value={reason}
              aria-invalid={!!reasonErr}
              onChange={(e) => {
                setReason(e.target.value)
                setReasonErr('')
              }}
            />
          </label>
        )}
        {reasonErr && (
          <p className="error" role="alert">
            {reasonErr}
          </p>
        )}
        <button
          className="primary wide"
          onClick={() =>
            confirm === 'selfVerify'
              ? act('selfVerify', { ...(reason.trim() ? { note: reason.trim() } : {}) })
              : act(confirm)
          }
        >
          {tr('Подтвердить')}
        </button>
        <button className="secondary wide" onClick={() => askCmd('')}>
          {tr('Назад')}
        </button>
      </>
    )
  return (
    <>
      <div className="row">
        <span className={'status ' + g.status}>{tr(states[g.status])}</span>
        <ModeBadge g={g} />
      </div>
      {!own && (
        <div className="left">
          <Avatar a={g.author} />
          {g.author.name}
        </div>
      )}
      <h3>{g.title}</h3>
      <p>{g.result}</p>
      {g.status === 'active' && (
        <h2>
          <TimerText t={g.due - currentNow} /> <small>{tr('до дедлайна')}</small>
        </h2>
      )}
      {g.status === 'paused' && (
        <p className="notice">
          {tr('Пауза до')} {fmt(g.pause! + day, g.zone)}
        </p>
      )}
      <Details x={g} />
      {g.pledge && <PledgeDetailCard key={g.pledge.version} pledge={g.pledge} run={run}/>}
      {g.repeat && (
        <div className="seriesInfo">
          <b className="repeatMark">
            <Repeat2 size={17} />
            {scheduleLabel(g.repeat)}
          </b>
          {g.nextDue && (
            <small>
              {tr('Следующий срок ·')} {fmt(g.nextDue, g.zone, now)}
            </small>
          )}
          {g.stopped && <small>{tr('Повторы остановлены')}</small>}
          {own && g.nextDue && (
            <button className="textBtn" onClick={() => askCmd('stopRepeat')}>
              {tr('Остановить повторы')}
            </button>
          )}
        </div>
      )}
      {g.pause && (
        <small>
          {tr('Первоначальный срок ·')} {fmt(g.original, g.zone)}
        </small>
      )}
      <p>
        {g.autoWords ? tr('Автопроверка')+' · '+g.autoWords+' '+tr('слов') : g.verified && g.status === 'confirmed'
          ? g.verified === 'self'
            ? tr('Подтверждено самостоятельно')
            : tr('Подтвердил') + ' ' + (g.reviewer?.name || tr('администратор'))
          : g.reviewer ? tr('Проверяет')+' '+g.reviewer.name : g.verificationMethod==='self'?tr('Самостоятельно'):tr('Проверка другом')}
        {g.fallback ? ' · ' + systemText(g.fallback) : ''}
      </p>
      {g.verifiedComment && <p className="notice">{g.verifiedComment}</p>}
      {g.reason && (
        <p className="notice">
          {g.outcome === 'missed' && g.reason === 'Пропущен срок' ? tr(g.reason) : g.reason}
        </p>
      )}
      {own && (!g.autoWords||g.status==='appeal') && !financial && !g.friend && active && !g.applicant && !d.me.demo && (
        <div className="stack">
          {!!d.friends?.accepted.length && <>
          <label>{tr('Кто проверит цель')}
            <select value={targetFriend} onChange={e=>setTargetFriend(e.target.value)}>
              <option value="">{tr('Выберите друга для проверки')}</option>
              {d.friends.accepted.map(f=><option key={f.id} value={f.id}>{f.name} · {f.id.slice(-6)}</option>)}
            </select>
          </label>
          <button className="primary" disabled={!targetFriend} onClick={()=>act('requestReviewer',{reviewerId:targetFriend})}>{tr('Назначить друга')}</button>
          </>}
          {!g.invite && <button className="secondary" onClick={()=>act('requestReviewer')}>{tr('Создать ссылку для друга')}</button>}
        </div>
      )}
      {own && g.invite && (
        <div className="panel pad stack">
          {g.applicant ? (
            <>
              <div className="left">
                <Avatar a={g.applicant} />
                {g.applicant.name} · {g.applicant.id.slice(-6)}
              </div>
              <button className="primary" onClick={() => act('assign')}>
                {tr('Подтвердить проверяющего')}
              </button>
            </>
          ) : (
            <>
              <b>{tr('Друг ещё не назначен')}</b>
              {d.features?.ff_accountability_partner && d.partner?.active && (
                <button className="primary" onClick={() => act('assignPartner')}>
                  {tr('Назначить партнёра')}: {d.partner.active.partner.name}
                </button>
              )}
              <button className="secondary" onClick={() => open('inviteFriend', g.id)}>
                {tr('Пригласить друга')} <ArrowUpRight />
              </button>
            </>
          )}
          <small>
            {tr('До')} {fmt(inviteUntil(g), g.zone)}{' '}
            {tr(
              'Сверьте имя и код друга перед назначением.',
            )}
          </small>
          <div className="row">
            <button className="textBtn" onClick={() => askCmd('renew')}>
              {tr('Сменить ссылку')}
            </button>
            <button className="textBtn" onClick={() => askCmd('decline')}>
              {tr('Отозвать')}
            </button>
          </div>
        </div>
      )}
      {g.suspicious && (
        <p className="notice">{tr('Обнаружено совпадение файла. Проверьте обстоятельства.')}</p>
      )}
      {g.purged ? (
        <p>{tr('Срок хранения материалов истёк.')}</p>
      ) : (
        <>
          {g.submissions.map((r, i) => (
            <Evidence key={i} r={r} zone={g.zone} title={tr('Отчёт №') + (i + 1)} />
          ))}
          {g.appeal && <Evidence r={g.appeal} zone={g.zone} title={tr('Апелляция')} />}
        </>
      )}
      {g.requested && g.status === 'submitted' && (
        <p className="notice">
          {tr('Нужно уточнение.')} {g.audit.find((e) => e.what === 'Нужно уточнение')?.reason}
        </p>
      )}
      {own && ['active', 'submitted'].includes(g.status) && g.due > now && (
        <button className="primary wide" onClick={() => open('submit', g.id)}>
          {last ? tr('Отправить новую версию') : tr('Отправить отчёт')} <ArrowUpRight />
        </button>
      )}
      {own &&
        d.features?.ff_self_verify &&
        !g.autoWords && g.mode === 'free' &&
        (g.commitmentMode ?? 'free') === 'free' &&
        !g.friend &&
        !g.invite &&
        ['active', 'submitted'].includes(g.status) &&
        g.due > currentNow && (
          <button className="secondary wide" onClick={() => askCmd('selfVerify')}>
            <Check />
            {tr('Подтвердить выполнение')}
          </button>
        )}
      {financial && peer && g.status==='appeal' && <button className="primary wide" onClick={()=>act('waivePledge')}>{tr('Принять апелляцию без перевода')}</button>}
      {financial && own && !g.resolved && (g.status==='appeal'||(g.status==='failed'&&g.outcome==='rejected'))&&<section className="stack">
        <p>{tr('Пока идёт спор, переводить деньги не нужно.')}</p>
        <label className="check"><input type="checkbox" checked={agreeLoss} onChange={e=>setAgreeLoss(e.target.checked)}/>{tr('Я согласен с невыполнением и суммой перевода')}</label>
        <button className="secondary wide" disabled={!agreeLoss} onClick={()=>act('acceptPledgeFailure',{accept:true})}>{tr('Перейти к расчёту')}</button></section>}
      {own && g.status === 'failed' && !g.resolved && !g.appeal && (now < g.failedAt! + day * 2 || (financial&&g.outcome==='rejected')) && (
        <button className="secondary wide" onClick={() => open('appeal', g.id)}>
          {financial && g.outcome === 'rejected'
            ? tr('Оспорить решение друга')
            : <>{tr('Обжаловать до')} {fmt(g.failedAt! + day * 2, g.zone)}</>}
        </button>
      )}
      {own && g.status === 'active' && !g.pause && (
        <button className="secondary wide" onClick={() => askCmd('pause')}>
          {tr('Взять паузу на 24 часа')}
        </button>
      )}
      {own && d.team && (
        <button className="secondary wide" onClick={() => act('visibility')}>
          {g.shared ? tr('Скрыть из пати') : tr('Показать прогресс в пати')}
        </button>
      )}
      {own && d.features?.ff_privacy_v2 && !d.me.demo && (
        <fieldset className="goalPrivacy" data-testid="goal-privacy">
          <legend>{tr('Видимость')}</legend>
          <label className="check">
            <input
              type="checkbox"
              checked={g.hideTitle ?? Boolean(d.privacy?.hideTitles)}
              onChange={(e) => savePrivacy('hideTitle', e.target.checked)}
            />
            {tr('Скрыть название от других')}
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={g.hideFailure ?? Boolean(d.privacy?.hideFailures)}
              onChange={(e) => savePrivacy('hideFailure', e.target.checked)}
            />
            {tr('Скрыть провал от других')}
          </label>
        </fieldset>
      )}
      {own && !active && !g.nextDue && (
        <button className="primary" onClick={() => open('new', g.id)}>
          {tr('Создать следующее')} <Plus />
        </button>
      )}
      {own && active && g.status !== 'appeal' && (!g.pledge || currentNow <= g.pledge.cancelUntil) && (
        <button className="textBtn danger" onClick={() => askCmd('cancel')}>
          {g.nextDue ? tr('Отменить этот раз') : tr('Отменить обязательство')}
        </button>
      )}
      {!own && !admin && peer && (g.status==='submitted'||(!financial && g.status==='appeal')) && (
          <>
            <label>
              {tr('Комментарий или обоснование')}
              <textarea
                placeholder={g.status === 'appeal' ? tr('Обоснуйте решение по апелляции') : tr('При отказе или уточнении укажите причину')}
                minLength={3}
                value={reason}
                aria-invalid={!!reasonErr}
                onChange={(e) => {
                  setReason(e.target.value)
                  setReasonErr('')
                }}
              />
            </label>
            {reasonErr && (
              <p className="error" role="alert">
                {reasonErr}
              </p>
            )}
            {last && (
              <button className="primary" onClick={() => review('yes')}>
                <Check />
                {tr('Подтвердить результат')}
              </button>
            )}
            <button className="secondary" onClick={() => review('no')}>
              {g.status==='appeal'?tr('Оставить решение'):tr('Отклонить')}
            </button>
            {peer && g.status === 'submitted' && g.due > now && (
              <button className="secondary" onClick={() => review('update')}>
                {tr('Запросить уточнение')}
              </button>
            )}
            {peer && g.status === 'appeal' && (
              <button className="textBtn" onClick={() => review('void')}>
                {tr('Аннулировать из-за сбоя')}
              </button>
            )}
          </>
        )}
      {peer && active && g.status!=='appeal' && (
        <button className="textBtn" onClick={() => askCmd('decline')}>
          {tr('Отказаться от проверки')}
        </button>
      )}
      <details>
        <summary>{tr('История и условия')}</summary>
        <p>
          {g.autoWords?tr('От 10 до 500 слов. ANT считает слова, но не оценивает содержание. Только без ставки.'):financial?tr('Если друг не проверит отчёт за сутки, перевод не потребуется.'):tr(
            'На апелляцию есть 48 часов. Если друг не ответит за сутки, можно назначить другого. Отчёт сохранится.',
          )}
        </p>
        {g.audit.map((a, i) => (
          <p key={i}>
            {fmt(a.at, g.zone)} · {tr(a.what)} {a.reason ? systemText(a.reason) : ''}
          </p>
        ))}
      </details>
    </>
  )
}
export function Installation({
  prompt,
  close,
  onPromptUsed,
}: {
  prompt: any
  close: () => void
  onPromptUsed?: () => void
}) {
  const [connection, setConnection] = useState<{ url?: string; qr?: string }>({})
  useEffect(() => {
    api('install')
      .then(setConnection)
      .catch(() => {})
  }, [])
  const [tab, setTab] = useState(ios ? 'iPhone' : android ? 'Android' : 'Компьютер')
  const instructions: Record<string, string[]> = {
    iPhone: [
      tr('Откройте сайт ANT в Safari.'),
      tr(
        'Нажмите «Поделиться» (квадрат со стрелкой вверх). В некоторых версиях кнопка находится в меню «Ещё».',
      ),
      tr('Выберите «На экран Домой». Если пункт скрыт, откройте «Изменить действия».'),
      tr('Включите «Открывать как веб-приложение», если такой пункт доступен. Нажмите «Добавить».'),
    ],
    Android: [
      tr('Откройте ANT в Chrome на телефоне.'),
      tr('Нажмите ⋮ рядом с адресной строкой.'),
      tr('Выберите «Установить и создать ярлык» или «Добавить на главный экран».'),
      tr('Нажмите «Установить» или «Добавить» и подтвердите.'),
    ],
    Компьютер: [
      tr('Откройте ANT в Chrome или Edge.'),
      tr(
        'Нажмите значок установки справа в адресной строке или откройте меню браузера и выберите установку сайта как приложения.',
      ),
      tr('Подтвердите установку ANT.'),
    ],
  }
  return (
    <>
      <div className="left">
        <img width="58" height="58" style={{ borderRadius: 12 }} src="/icon-192.png" alt="ANT" />
        <b>{tr('Быстрый доступ к своим целям')}</b>
      </div>
      {tg()?.initData && (
        <p>{tr('Если открыт Telegram, выберите «Открыть в браузере» в меню приложения.')}</p>
      )}
      {connection.url && (
        <div className="qr">
          <img src={connection.qr} alt={tr('QR-код сайта ANT')} />
          <div>
            <b>{tr('Открыть на телефоне')}</b>
            <small>
              {tr('Наведите камеру на код')}{' '}
              {connection.url.startsWith('http:') ? tr('в той же сети Wi-Fi.') : ''}
            </small>
            <a href={connection.url} className="anchor">
              {connection.url}
            </a>
          </div>
        </div>
      )}
      <div className="tabs">
        {Object.keys(instructions).map((k) => (
          <button key={k} onClick={() => setTab(k)} className={tab === k ? 'selected' : ''}>
            {tr(k)}
          </button>
        ))}
      </div>
      <ol>
        {instructions[tab].map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      {!window.isSecureContext && (
        <p>{tr('Для установки откройте сайт по защищённому адресу HTTPS.')}</p>
      )}
      {prompt && (
        <button
          className="primary"
          onClick={async () => {
            try {
              await prompt.prompt()
              await prompt.userChoice
            } finally {
              onPromptUsed?.()
              close()
            }
          }}
        >
          <Download />
          {tr('Установить ANT')}
        </button>
      )}
      <button className="secondary" onClick={close}>
        {tr('Понятно')}
      </button>
    </>
  )
}
export function Invite({
  code,
  kind,
  d,
  fail,
}: {
  code: string
  kind: string
  d: Data
  fail: (e: unknown) => void
}) {
  const [copied, set] = useState(false)
  const link = (d.installUrl || location.origin) + '/?join=' + code
  const msg =
    kind === 'party' ? tr('Присоединяйся к моей пати в ANT') : tr('Проверишь моё обязательство в ANT?')
  const deep = d.botName ? 'https://t.me/' + d.botName + '?startapp=' + kind + '_' + code : link
  return (
    <>
      <p>
        {kind === 'party'
          ? tr('Ссылка пати действует 7 дней.')
          : tr('Друг увидит условия. После его согласия подтвердите назначение в карточке цели.')}
      </p>
      <input aria-label={tr('Ссылка')} readOnly value={link} onFocus={(e) => e.target.select()} />
      <button
        className="primary"
        onClick={async () => {
          api('do', { action: 'analytics', name: 'share_clicked' }).catch(() => {})
          try {
            await navigator.clipboard.writeText(link)
            set(true)
          } catch {
            fail(tr('Выделите ссылку и скопируйте вручную'))
          }
        }}
      >
        {copied ? <Check /> : <Copy />}
        {copied ? tr('Скопировано') : tr('Скопировать ссылку')}
      </button>
      <a
        className="secondary"
        target="_blank"
        rel="noopener"
        onClick={() => api('do', { action: 'analytics', name: 'share_clicked' }).catch(() => {})}
        href={
          'https://t.me/share/url?url=' + encodeURIComponent(deep) + '&text=' + encodeURIComponent(msg)
        }
      >
        <Send size={19} />
        {tr('Поделиться в Telegram')}
      </a>
      {typeof navigator.share === 'function' && (
        <button
          className="secondary"
          onClick={() => navigator.share({ title: 'ANT', text: msg, url: link }).catch(() => {})}
        >
          <Share2 />
          {tr('Другие приложения')}
        </button>
      )}
      {link.startsWith('http:') && (
        <small>
          {d.installUrl
            ? tr('Локальная ссылка для участников в одной сети Wi-Fi.')
            : tr('Локальная ссылка откроется только на этом компьютере.')}
        </small>
      )}
    </>
  )
}
