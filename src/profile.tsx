import { tr, useLanguage } from './language'
import { LanguagePicker } from './language'
import { useEffect, useState } from 'react'
import {
  Bell,
  ChevronRight,
  Download,
  Link2,
  LogOut,
  RefreshCw,
  Settings,
  Shield,
  UserRoundPlus,
  LogIn,
} from 'lucide-react'
import {
  DEFAULT_NOTIFICATION_PREFS,
  DEFAULT_PRIVACY,
  type NotificationPrefs,
  type PrivacySettings,
  type Visibility,
} from '../shared'
import { api, tg } from './api'
import {
  getPhraseIndex,
  isMotivationEnabled,
  isPushEnabled,
  nextPhraseIndex,
  notificationPermission,
  pickMotivationalPhrase,
  requestPushPermission,
  sendMotivationalNotification,
  setMotivationEnabled,
  setPushEnabled,
} from './push'
import { Policy, SelectZone } from './forms'
import { Avatar, type Props } from './ui'
const ANT_AVATARS = [
  { id: 10, label: 'ANT · Обсидиан' },
  { id: 11, label: 'Колония · Гекс' },
  { id: 12, label: 'Импульс · Вектор' },
  { id: 13, label: 'Хроно · Срок' },
  { id: 14, label: 'Союз · Партнёр' },
  { id: 15, label: 'Вершина · Серия' },
]

function focusFriends(summary: HTMLElement | null) {
  if (summary?.parentElement?.hasAttribute('open')) {
    requestAnimationFrame(()=> {
      if (summary.isConnected) {
        summary.focus()
        summary.scrollIntoView({block:'start'})
      }
    })
  }
}

export function Profile({
  showFriends,
  props,
  logout,
  theme,
  setTheme,
}: {
  showFriends: boolean
  props: Props
  logout: () => void
  theme: string
  setTheme: (x: string) => void
}) {
  const { d, open, run, go } = props,
    u = d.me
  const language = useLanguage()
  const [zone, setZone] = useState(u.zone),
    [avatarPick, setAvatarPick] = useState<number | undefined>(u.avatar),
    [edit, editing] = useState(false),
    [privacy, setPrivacy] = useState<PrivacySettings>(() => d.privacy || DEFAULT_PRIVACY),
    [notifPrefs, setNotifPrefs] = useState<NotificationPrefs>(
      () => d.notificationPrefs || DEFAULT_NOTIFICATION_PREFS,
    ),
    [pushPerm, setPushPerm] = useState(() => notificationPermission()),
    [pushOn, setPushOn] = useState(() => isPushEnabled()),
    [motivationOn, setMotivationOn] = useState(() => isMotivationEnabled()),
    [phraseIdx, setPhraseIdx] = useState(() => getPhraseIndex()),
    [pushStatus, setPushStatus] = useState(''),
    [linkStatus, setLinkStatus] = useState('')
  useEffect(() => {
    if (d.privacy) setPrivacy(d.privacy)
  }, [d.privacy])
  useEffect(() => {
    if (d.notificationPrefs) setNotifPrefs(d.notificationPrefs)
  }, [d.notificationPrefs])
  return (
    <>
      <div className="left">
        <Avatar a={u} size={56} />
        <div>
          <h3>{u.name}</h3>
          <small>
            {u.demo ? tr('Деморежим · примеры целей и друзей') : u.login + ' · ' + u.id.slice(-6)}
          </small>
        </div>
      </div>
      <button type="button" className="membershipLink" onClick={()=>open('plans')}>
        <span><b>ANT {d.access?.plan==='pro'?'Pro':d.access?.plan==='party'?'Party':'Free'}</b> · {tr('Тарифы ANT')}</span><ChevronRight size={17} aria-hidden="true"/>
      </button>
      {!!d.pledgeSummary?.pending.length && <section className="stack"><b>{tr('Ожидают расчёта')}</b>{d.pledgeSummary.pending.map(p=><button className="row lined" key={p.goalId} onClick={()=>open('detail',p.goalId)}>{p.amountKzt} ₸ → {p.recipientName}</button>)}</section>}
      <LanguagePicker />
      <details>
        <summary>{tr('Аватар профиля')}</summary>
        <div className="stack">
          <div className="avatarGrid" role="group" aria-label={tr('Стандартные аватары ANT')}>
            {ANT_AVATARS.map((item) => {
              const selected = (avatarPick ?? u.avatar) === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  className={'avatarPick' + (selected ? ' selected' : '')}
                  aria-pressed={selected}
                  aria-label={tr(item.label)}
                  title={tr(item.label)}
                  onClick={() => {
                    setAvatarPick(item.id)
                    if (!u.demo) {
                      void run(
                        {
                          action: 'profile',
                          name: u.name,
                          quiet: u.quiet,
                          endQuiet: u.endQuiet,
                          zone: u.zone,
                          reminders: u.reminders,
                          avatar: item.id,
                        },
                        tr('Аватар обновлён'),
                        true,
                      )
                    }
                  }}
                >
                  <Avatar a={{ id: u.id, name: u.name, avatar: item.id }} size={52} />
                </button>
              )
            })}
          </div>
          <small>
            {u.demo
              ? tr('Войдите или создайте профиль, чтобы сохранить выбранный аватар ANT.')
              : tr(
                  '6 минималистичных аватаров в стиле ANT: обсидиан, колония, вектор, хроно, союз и вершина.',
                )}
          </small>
        </div>
      </details>
      {u.blocked && <p className="notice">{tr('Создание и приглашения приостановлены')}</p>}
      {u.demo ? (
        <>
          <button className="primary" onClick={() => open('register')}>
            <UserRoundPlus />
            {tr('Создать личный профиль')}
          </button>
          <button className="secondary" onClick={() => open('login')}>
            <LogIn />
            {tr('Войти')}
          </button>
        </>
      ) : (
        <button className="row lined" onClick={() => editing(!edit)}>
          <Settings />
          {tr('Профиль и напоминания')}
          <ChevronRight />
        </button>
      )}
      {edit && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            const b = Object.fromEntries(new FormData(e.currentTarget))
            void run(
              {
                action: 'profile',
                ...b,
                reminders: !!b.reminders,
                zone,
                ...(avatarPick != null ? { avatar: avatarPick } : {}),
              },
              tr('Настройки сохранены'),
            )
          }}
        >
          <label>
            {tr('Ваше имя')}
            <input required name="name" defaultValue={u.name} maxLength={40} />
          </label>
          <SelectZone value={zone} set={setZone} />
          <label className="check">
            <input type="checkbox" name="reminders" defaultChecked={u.reminders} />
            {tr('Напоминания о сроках')}
          </label>
          <div className="choice">
            <label>
              {tr('Тишина с')}
              <input name="quiet" type="time" required defaultValue={u.quiet} />
            </label>
            <label>
              {tr('До')}
              <input name="endQuiet" type="time" required defaultValue={u.endQuiet} />
            </label>
          </div>
          <small>
            {tr(
              'Не более трёх напоминаний в день. Если тихие часы заканчиваются после срока, напоминание пропускается.',
            )}
          </small>
          <p>
            {u.bot
              ? tr('Уведомления приходят в Telegram и в ANT.')
              : tr(
                  'Уведомления доступны в центре уведомлений ANT. Для доставки через бота войдите из Telegram.',
                )}
          </p>
          {d.botName && (
            <a
              className="anchor"
              href={'https://t.me/' + d.botName + '?start=ant'}
              target="_blank"
              rel="noopener"
            >
              {tr('Открыть бота ↗')}
            </a>
          )}
          <button className="primary" type="submit">
            {tr('Сохранить')}
          </button>
        </form>
      )}
      <button className="row lined" onClick={() => open('install')}>
        <Download />
        {tr('На главный экран')}
        <ChevronRight />
      </button>
      {!u.demo && (
        <details>
          <summary>{tr('Привязанные аккаунты')}</summary>
          <div className="stack">
            <div className="accountRow">
              <div className="grow">
                <b>Telegram</b>
                <small>
                  {u.tg
                    ? tr('Привязан · уведомления в боте') + (u.bot ? ' ✓' : '')
                    : d.botName
                      ? tr('Откройте @') + d.botName + tr(' для входа без пароля и уведомлений')
                      : tr('Для привязки укажите BOT_TOKEN, BOT_NAME и HTTPS PUBLIC_URL')}
                </small>
              </div>
              {u.tg ? (
                <span className="status confirmed">{tr('Подключено')}</span>
              ) : tg()?.initData ? (
                <button
                  type="button"
                  className="smallBtn"
                  onClick={async () => {
                    try {
                      await api('auth', { action: 'linkTelegram', init: tg().initData })
                      setLinkStatus(tr('Telegram привязан. Обновите страницу при необходимости.'))
                    } catch (e) {
                      setLinkStatus(e instanceof Error ? e.message : String(e))
                    }
                  }}
                >
                  <Link2 size={15} />
                  {tr('Привязать')}
                </button>
              ) : d.botName ? (
                <a
                  className="smallBtn"
                  href={'https://t.me/' + d.botName + '?start=ant'}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {tr('Открыть')}
                </a>
              ) : (
                <span className="status">{tr('Не настроен')}</span>
              )}
            </div>
            <div className="accountRow">
              <div className="grow">
                <b>Google</b>
                <small>
                  {d.googleClientId
                    ? tr('Google OAuth настроен на сервере')
                    : tr('Требуется GOOGLE_CLIENT_ID и HTTPS-домен')}
                </small>
              </div>
              <span className="status">{d.googleClientId ? tr('Готово') : tr('Не настроен')}</span>
            </div>
            {linkStatus && <small role="status">{linkStatus}</small>}
          </div>
        </details>
      )}
      <details>
        <summary>{tr('Push-уведомления и мотивация')}</summary>
        <div className="stack pushBox">
          <div className="accountRow">
            <div className="grow">
              <b>{tr('Уведомления в браузере')}</b>
              <small>
                {pushPerm === 'unsupported'
                  ? tr(
                      'Браузер не поддерживает Notifications API (на iPhone установите ANT на экран Домой)',
                    )
                  : pushPerm === 'denied'
                    ? tr('Заблокированы в настройках браузера')
                    : pushOn
                      ? tr('Включены · соблюдаются тихие часы')
                      : tr('Показываются не чаще 1 раза в день, без спама и упрёков')}
              </small>
            </div>
            {pushPerm === 'granted' ? (
              <button
                type="button"
                className={pushOn ? 'secondary' : 'smallBtn'}
                onClick={() => {
                  const next = !pushOn
                  setPushEnabled(next)
                  setPushOn(next)
                  setPushStatus(next ? tr('Уведомления включены') : tr('Уведомления приостановлены'))
                }}
              >
                {pushOn ? tr('Выключить') : tr('Включить')}
              </button>
            ) : (
              <button
                type="button"
                className="smallBtn"
                disabled={pushPerm === 'unsupported' || pushPerm === 'denied'}
                onClick={async () => {
                  const res = await requestPushPermission()
                  setPushPerm(res)
                  setPushOn(res === 'granted')
                  setPushStatus(
                    res === 'granted'
                      ? tr('Разрешение получено — можете проверить уведомление')
                      : tr('Разрешение не выдано'),
                  )
                }}
              >
                <Bell size={15} />
                {tr('Разрешить')}
              </button>
            )}
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={motivationOn}
              onChange={(e) => {
                setMotivationEnabled(e.target.checked)
                setMotivationOn(e.target.checked)
              }}
            />
            {tr('Спокойные мотивационные фразы раз в день')}
          </label>
          <div className="phrasePreview">
            <small>{tr('Фраза дня')}</small>
            <p>{pickMotivationalPhrase(language, phraseIdx)}</p>
          </div>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button
              type="button"
              className="secondary grow"
              onClick={async () => {
                const ok = await sendMotivationalNotification(language, {
                  phrase: pickMotivationalPhrase(language, phraseIdx),
                  tag: 'ant-test-' + Date.now(),
                })
                setPushStatus(
                  ok
                    ? tr('Тестовое уведомление отправлено')
                    : tr('Сначала разрешите уведомления в браузере'),
                )
              }}
            >
              <Bell size={15} />
              {tr('Проверить')}
            </button>
            <button type="button" className="secondary" onClick={() => setPhraseIdx(nextPhraseIndex())}>
              <RefreshCw size={15} />
              {tr('Другая фраза')}
            </button>
          </div>
          <small>
            {d.pushVapidPublicKey
              ? tr('Серверные фоновые пуши готовы (VAPID настроен).')
              : tr('Фоновая доставка на закрытой вкладке требует VAPID-ключей на HTTPS-сервере.')}
          </small>
          <button type="button" className="secondary wide" onClick={() => open('pushOnboarding')}>
            <Bell size={15} />
            {tr('Инструкция по уведомлениям')}
          </button>
          {pushStatus && <small role="status">{pushStatus}</small>}
        </div>
      </details>
      {!u.demo && d.features?.ff_privacy_v2 && (
        <details>
          <summary>{tr('Приватность и видимость')}</summary>
          <div className="stack">
            <label>
              {tr('Кто видит новые обязательства')}
              <select
                value={privacy.defaultVisibility}
                onChange={(e) =>
                  setPrivacy({ ...privacy, defaultVisibility: e.target.value as Visibility })
                }
              >
                <option value="private">{tr('Только я')}</option>
                <option value="partner">{tr('Партнёр')}</option>
                <option value="friends">{tr('Друзья')}</option>
                <option value="party">{tr('Участники пати')}</option>
                <option value="link">{tr('По ссылке')}</option>
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={privacy.hideFailures}
                onChange={(e) => setPrivacy({ ...privacy, hideFailures: e.target.checked })}
              />
              {tr('Скрывать проваленные обязательства')}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={privacy.hideTitles}
                onChange={(e) => setPrivacy({ ...privacy, hideTitles: e.target.checked })}
              />
              {tr('Скрывать названия целей от других')}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={privacy.showInLeaderboards}
                onChange={(e) => setPrivacy({ ...privacy, showInLeaderboards: e.target.checked })}
              />
              {tr('Показывать меня в рейтингах')}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={privacy.allowFriendRequests}
                onChange={(e) => setPrivacy({ ...privacy, allowFriendRequests: e.target.checked })}
              />
              {tr('Разрешать заявки в друзья')}
            </label>
            <button
              className="primary"
              type="button"
              onClick={() => run({ action: 'privacy', settings: privacy }, tr('Настройки сохранены'))}
            >
              {tr('Сохранить приватность')}
            </button>
          </div>
        </details>
      )}
      {!u.demo && d.features?.ff_notifications_v2 && (
        <details>
          <summary>{tr('Настройки уведомлений')}</summary>
          <div className="stack">
            <label className="check">
              <input
                type="checkbox"
                checked={notifPrefs.reminders}
                onChange={(e) => setNotifPrefs({ ...notifPrefs, reminders: e.target.checked })}
              />
              {tr('Напоминания о сроках')}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={notifPrefs.reactions}
                onChange={(e) => setNotifPrefs({ ...notifPrefs, reactions: e.target.checked })}
              />
              {tr('Реакции и поддержка')}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={notifPrefs.reports}
                onChange={(e) => setNotifPrefs({ ...notifPrefs, reports: e.target.checked })}
              />
              {tr('Еженедельные отчёты')}
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={notifPrefs.party_activity}
                onChange={(e) => setNotifPrefs({ ...notifPrefs, party_activity: e.target.checked })}
              />
              {tr('Активность пати и челленджей')}
            </label>
            <small>
              {tr(
                'Системные уведомления (апелляции, решения партнёра, ограничения аккаунта) всегда остаются во внутреннем центре.',
              )}
            </small>
            <button
              className="primary"
              type="button"
              onClick={() =>
                run({ action: 'notificationPrefs', prefs: notifPrefs }, tr('Настройки сохранены'))
              }
            >
              {tr('Сохранить уведомления')}
            </button>
          </div>
        </details>
      )}
      {!u.demo && d.features?.ff_friends && d.friends && (
        <details open={showFriends}>
          <summary autoFocus={showFriends} ref={focusFriends}>
            {tr('Друзья и доступ')} ({d.friends.accepted.length})
          </summary>
          <div className="stack">
            {d.friends.incoming.map((f) => (
              <div key={f.id} className="row lined">
                <Avatar a={f} />
                <span className="grow">{f.name}</span>
                <button
                  type="button"
                  className="primary"
                  onClick={() =>
                    run(
                      { action: 'friendRespond', user: f.id, decision: 'accept' },
                      tr('Приглашение принято'),
                    )
                  }
                >
                  {tr('Принять')}
                </button>
                <button
                  type="button"
                  className="textBtn"
                  onClick={() => run({ action: 'friendRespond', user: f.id, decision: 'decline' })}
                >
                  {tr('Отклонить')}
                </button>
              </div>
            ))}
            {d.friends.accepted.map((f) => (
              <div key={f.id} className="row lined">
                <Avatar a={f} />
                <span className="grow">{f.name}</span>
                <button
                  type="button"
                  className="textBtn"
                  onClick={() => run({ action: 'friendRemove', user: f.id })}
                >
                  {tr('Удалить')}
                </button>
                <button
                  type="button"
                  className="textBtn danger"
                  onClick={() => run({ action: 'userBlock', user: f.id })}
                >
                  {tr('Ограничить')}
                </button>
              </div>
            ))}
            {d.friends.blocked.map((f) => (
              <div key={f.id} className="row lined">
                <span className="grow">{f.name}</span>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => run({ action: 'userUnblock', user: f.id })}
                >
                  {tr('Снять ограничение')}
                </button>
              </div>
            ))}
            {d.features?.ff_invitations_v2 && (
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  run({ action: 'inviteCreate', kind: 'friend', maxUses: 1 }, tr('Ссылка создана'))
                }
              >
                {tr('Создать приглашение в друзья')}
              </button>
            )}
            {d.invitations?.map((inv) => (
              <div key={inv.id} className="row lined">
                <small className="grow">{inv.deepLink || inv.webUrl || inv.code}</small>
                <button
                  type="button"
                  className="textBtn"
                  onClick={() =>
                    navigator.clipboard
                      ?.writeText(inv.deepLink || inv.webUrl || inv.code)
                      .catch(() => {})
                  }
                >
                  {tr('Копировать')}
                </button>
                <button
                  type="button"
                  className="textBtn danger"
                  onClick={() => run({ action: 'inviteRevoke', id: inv.id })}
                >
                  {tr('Отозвать')}
                </button>
              </div>
            ))}
          </div>
        </details>
      )}
      <label>
        {tr('Оформление')}
        <select value={theme} onChange={(e) => setTheme(e.target.value)}>
          <option value="dark">{tr('Тёмное')}</option>
          <option value="light">{tr('Светлое')}</option>
          <option value="auto">{tr('Как на устройстве')}</option>
        </select>
      </label>
      {u.admin && (
        <button className="secondary" onClick={() => go('admin')}>
          <Shield />
          {tr('Управление пилотом')}
        </button>
      )}
      <Policy />
      {!u.demo && (
        <>
          <button className="secondary" onClick={logout}>
            <LogOut />
            {tr('Выйти')}
          </button>
          <button className="textBtn danger" onClick={() => open('delete')}>
            {tr('Удалить профиль')}
          </button>
        </>
      )}
    </>
  )
}
export function Members({ props }: { props: Props }) {
  const { d, open, run } = props,
    p = d.team!
  const owner = d.me.id === p.owner
  const [choice, set] = useState<{ action: string; user?: string; label: string }>()
  if (choice)
    return (
      <>
        <p>{choice.label}?</p>
        <p>
          {tr(
            'Отдельные назначения на проверку сохранятся. Для отказа откройте карточку соответствующего обязательства.',
          )}
        </p>
        <button className="primary" onClick={() => run(choice, tr('Сохранено'))}>
          {tr('Подтвердить')}
        </button>
        <button className="secondary" onClick={() => set(undefined)}>
          {tr('Назад')}
        </button>
      </>
    )
  return (
    <>
      <h3>{p.name}</h3>
      {p.members.map((m) => (
        <div className="row lined" key={m.id}>
          <Avatar a={m} />
          <div className="grow">
            {m.name}
            <small>{m.id === p.owner ? tr('Владелец') : tr('Участник')}</small>
          </div>
          {owner && m.id !== d.me.id && (
            <details>
              <summary>{tr('Управление')}</summary>
              <button
                className="textBtn"
                onClick={() =>
                  set({ action: 'transfer', user: m.id, label: tr('Передать права владельца') })
                }
              >
                {tr('Передать права')}
              </button>
              <button
                className="textBtn danger"
                onClick={() => set({ action: 'kick', user: m.id, label: tr('Исключить участника') })}
              >
                {tr('Исключить')}
              </button>
            </details>
          )}
        </div>
      ))}
      {owner && (
        <>
          <button className="primary" onClick={() => open('inviteTeam')}>
            {tr('Пригласить друга')}
          </button>
          {p.code && (
            <button
              className="secondary"
              onClick={() => set({ action: 'revoke', label: tr('Отозвать текущую ссылку') })}
            >
              {tr('Отозвать ссылку')}
            </button>
          )}
          {d.features?.ff_party_v2 && (
            <button
              className="textBtn danger"
              onClick={() => set({ action: 'partyClose', label: tr('Закрыть пати') })}
            >
              {tr('Закрыть пати')}
            </button>
          )}
        </>
      )}
      <button
        className="textBtn danger"
        onClick={() => set({ action: 'leave', label: tr('Выйти из пати') })}
      >
        {tr('Выйти из пати')}
      </button>
    </>
  )
}
