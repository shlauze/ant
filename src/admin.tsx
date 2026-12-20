import { formatKzt } from './pledge'
import { tr, systemText } from './language'
import { useMemo, useState, useEffect, useCallback } from 'react'
import { RefreshCw } from 'lucide-react'
import { api } from './api'
import { hour, states, type AdminData, type VisibleGoal } from '../shared'
import { fmt, type Props } from './ui'
export function Admin({ props, fail, rev }: { props: Props; fail: (e: unknown) => void; rev: number }) {
  const { open, d, run, now } = props
  const [data, set] = useState<AdminData>(),
    [filter, select] = useState('Очередь'),
    [q, query] = useState(''),
    [reason, change] = useState(''),
    [rolloutDrafts, setRolloutDrafts] = useState<Record<string, string>>({}),
    [overrideUsers, setOverrideUsers] = useState<Record<string, string>>({}),
    [excludeUserId, setExcludeUserId] = useState(''),
    [savingFlag, setSavingFlag] = useState(false)
  const load = useCallback(() => {
    api<AdminData>('admin').then(set).catch(fail)
  }, [])
  useEffect(() => {
    load()
  }, [d.me.id, rev, load])
  const list = useMemo(() => {
    if (!data) return []
    const terms = q.toLowerCase(),
      match = (s: string) => s.toLowerCase().includes(terms)
    const since = (g: VisibleGoal) => g.escalated || g.changed
    return data.all
      .filter(
        (g) =>
          filter === 'Контракты' ||
          (filter === 'Апелляции' && g.commitmentMode!=='financial' && g.status === 'appeal') ||
          (filter === 'Очередь' && ((g.status === 'submitted' && !g.friend) || (g.pledge?.status==='receipt_submitted' && g.pledge.beneficiaryKind==='charity'))),
      )
      .filter((g) => match(g.title + g.author.name + g.id))
      .sort((a, b) => since(a) - since(b))
  }, [data, filter, q])
  if (!data) return <p>{tr('Загрузка очереди…')}</p>
  const terms = q.toLowerCase(),
    match = (s: string) => s.toLowerCase().includes(terms)
  const since = (g: VisibleGoal) => g.escalated || g.changed

  async function runAdmin(body: Record<string, unknown>, msg: string) {
    if (savingFlag) return
    setSavingFlag(true)
    try {
      const ok = await run(body, msg)
      if (ok) load()
    } finally {
      setSavingFlag(false)
    }
  }

  function requireReason(): string | null {
    if (reason.trim().length < 3) {
      fail(tr('Укажите причину не менее трёх символов'))
      return null
    }
    return reason.trim()
  }

  return (
    <div className="page stack">
      <div className="sectionTitle">
        <h1>
          {tr('Пилот')}
          <span>.</span>
        </h1>
        <button type="button" className="icon" aria-label={tr('Обновить')} onClick={load}>
          <RefreshCw size={18} />
        </button>
      </div>
      <div className="tabs">
        {[
          'Очередь',
          'Апелляции',
          'Контракты',
          'Жалобы',
          'Участники',
          'Метрики',
          'A/B',
          'Настройки',
          'Журнал',
        ].map((k) => (
          <button
            key={k}
            className={filter === k ? 'selected' : ''}
            onClick={() => {
              select(k)
              query('')
            }}
          >
            {tr(k)}
          </button>
        ))}
      </div>
      {!['Настройки', 'Метрики', 'A/B'].includes(filter) && (
        <input
          type="search"
          placeholder={tr('Поиск')}
          aria-label={tr('Поиск')}
          value={q}
          onChange={(e) => query(e.target.value)}
        />
      )}
      <div className="panel list">
        {['Контракты', 'Очередь', 'Апелляции'].includes(filter) &&
          (!list.length ? (
            <p>{tr('Нет записей')}</p>
          ) : (
            list.map((g) => (
              <button key={g.id} className="row lined" onClick={() => open('case', g.id)}>
                <span className="grow">
                  <b>{g.title}</b>
                  <small>
                    {g.author.name} · {g.pledge?.status==='receipt_submitted' ? tr('Чек на проверке') : systemText(g.fallback || states[g.status])}{g.pledge && <> · {formatKzt(g.pledge.amountKzt)}</>} {tr('· срок')}{' '}
                    {fmt(g.due, g.zone)}
                  </small>
                </span>
                <span className={now - since(g) > 24 * hour ? 'danger' : ''}>
                  {Math.floor((now - since(g)) / hour)} {tr('ч ↗')}
                </span>
              </button>
            ))
          ))}
        {filter === 'Жалобы' && (
          <div className="stack">
            <input
              placeholder={tr('Причина решения модератора')}
              value={reason}
              onChange={(e) => change(e.target.value)}
            />
            {!(data.reports || []).length && <p>{tr('Нет записей')}</p>}
            {(data.reports || [])
              .filter((r) => match(r.targetTitle + r.reporter.name + r.targetOwner.name + r.reason))
              .map((r) => {
                const ownerBlocked = data.people.find((p) => p.id === r.targetOwner.id)?.blocked
                return (
                  <div key={r.id} className="lined stack">
                    <div className="row" style={{ flexWrap: 'wrap' }}>
                      <b className="grow">
                        {r.targetTitle} <small className="muted">[{r.targetType}]</small>
                      </b>
                      <span className="pill">{tr(r.status)}</span>
                      {r.isHidden && <span className="pill">{tr('Скрыто')}</span>}
                    </div>
                    <small>
                      {r.reporter.name} → {r.targetOwner.name} · {tr(r.reason)}
                      {r.comment ? ' · ' + r.comment : ''}
                    </small>
                    <div className="row" style={{ flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          const why = requireReason()
                          if (why)
                            void runAdmin(
                              { action: 'reportReview', id: r.id, decision: 'dismissed', reason: why },
                              tr('Жалоба отклонена'),
                            )
                        }}
                      >
                        {tr('Отклонить')}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          const why = requireReason()
                          if (why)
                            void runAdmin(
                              { action: 'reportReview', id: r.id, decision: 'resolved', reason: why },
                              tr('Жалоба закрыта'),
                            )
                        }}
                      >
                        {tr('Закрыть')}
                      </button>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => {
                          const why = requireReason()
                          if (why)
                            void runAdmin(
                              {
                                action: 'reportReview',
                                id: r.id,
                                decision: 'resolved',
                                hide: true,
                                reason: why,
                              },
                              tr('Скрыто и закрыто'),
                            )
                        }}
                      >
                        {tr('Скрыть и закрыть')}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          const why = requireReason()
                          if (why)
                            void runAdmin(
                              {
                                action: r.isHidden ? 'contentRestore' : 'contentHide',
                                targetType: r.targetType,
                                targetId: r.targetId,
                                reason: why,
                              },
                              r.isHidden ? tr('Объект восстановлен') : tr('Объект скрыт'),
                            )
                        }}
                      >
                        {r.isHidden ? tr('Восстановить') : tr('Скрыть объект')}
                      </button>
                      {r.targetOwner.id !== d.me.id && !ownerBlocked && (
                        <button
                          type="button"
                          className="textBtn danger"
                          onClick={() => {
                            const why = requireReason()
                            if (why)
                              void runAdmin(
                                { action: 'block', user: r.targetOwner.id, reason: why },
                                tr('Доступ обновлён'),
                              )
                          }}
                        >
                          {tr('Заблокировать автора')}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            {(data.hiddenContent || []).length > 0 && (
              <>
                <b>{tr('Скрытый контент')}</b>
                {(data.hiddenContent || []).map((h) => (
                  <div
                    key={h.targetType + ':' + h.targetId}
                    className="row lined"
                    style={{ flexWrap: 'wrap' }}
                  >
                    <div className="grow">
                      <b>{h.targetTitle}</b>
                      <small>
                        [{h.targetType}] · {h.reason}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        const why = requireReason()
                        if (why)
                          void runAdmin(
                            {
                              action: 'contentRestore',
                              targetType: h.targetType,
                              targetId: h.targetId,
                              reason: why,
                            },
                            tr('Объект восстановлен'),
                          )
                      }}
                    >
                      {tr('Восстановить')}
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
        {filter === 'Метрики' &&
          Object.entries(data.metrics).map(([k, v]) => (
            <div key={k} className="row lined">
              <span>{systemText(k)}{['Выполнение с ценой слова','Выполнение без цены слова'].includes(k)&&typeof v==='string'&&v.includes('%')&&<><br/><meter aria-label={systemText(k)} min={0} max={100} value={parseInt(v,10)}/></>}</span>
              <b>{typeof v === 'string' ? systemText(v) : v}</b>
            </div>
          ))}
        {filter === 'A/B' && (
          <div className="stack">
            <div className="lined stack">
              <b>{tr('Исключения из аналитики A/B (команда / QA)')}</b>
              <small>
                {tr('Действует только на статистику экспериментов и не даёт дополнительных прав.')}
              </small>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {data.people.length > 0 && (
                  <select
                    aria-label={tr('Пользователь из списка')}
                    value={data.people.some((u) => u.id === excludeUserId) ? excludeUserId : ''}
                    onChange={(e) => setExcludeUserId(e.target.value)}
                  >
                    <option value="">{tr('Пользователь из списка')}</option>
                    {data.people.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.login}) — {u.id}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  aria-label={tr('user_id для исключения из A/B')}
                  placeholder={tr('Или введите user_id вручную')}
                  value={excludeUserId}
                  maxLength={64}
                  onChange={(e) => setExcludeUserId(e.target.value)}
                />
                <button
                  type="button"
                  className="secondary"
                  disabled={savingFlag || !excludeUserId.trim()}
                  onClick={() =>
                    void runAdmin(
                      { action: 'experimentExclude', user: excludeUserId.trim(), excluded: true },
                      tr('Исключён из аналитики A/B'),
                    ).then(() => setExcludeUserId(''))
                  }
                >
                  {tr('Исключить из A/B')}
                </button>
              </div>
              {(data.experimentExclusions || []).map((ex) => (
                <div key={ex.userId} className="row lined" style={{ flexWrap: 'wrap' }}>
                  <div className="grow">
                    <code>{ex.userId}</code>
                    {ex.userName && (
                      <small>
                        {' '}
                        {ex.userName} ({ex.login})
                      </small>
                    )}
                  </div>
                  <span className="pill">
                    {ex.source === 'both' ? tr('ENV+БД') : ex.source === 'env' ? tr('ENV') : tr('БД')}
                  </span>
                  {ex.source !== 'env' && (
                    <button
                      type="button"
                      className="textBtn"
                      disabled={savingFlag}
                      onClick={() =>
                        void runAdmin(
                          { action: 'experimentExclude', user: ex.userId, excluded: false },
                          tr('Возвращён в аналитику A/B'),
                        )
                      }
                    >
                      {tr('Вернуть')}
                    </button>
                  )}
                </div>
              ))}
            </div>
            {(data.experiments || []).map((exp) => {
              const draftPct = rolloutDrafts[exp.key] ?? String(exp.rolloutPct)
              const selectedUid = overrideUsers[exp.key] ?? data.people[0]?.id ?? ''
              return (
                <div key={exp.key} className="lined stack">
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <code>{exp.key}</code>
                    <span className="pill">
                      {exp.bucketScope === 'party' ? tr('На пати') : tr('На пользователя')}
                    </span>
                    {exp.preliminary && <span className="pill">{tr('Предварительные данные')}</span>}
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={exp.enabled}
                        disabled={savingFlag}
                        onChange={(e) =>
                          void runAdmin(
                            {
                              action: 'featureFlag',
                              key: exp.key,
                              enabled: e.target.checked,
                              rolloutPct: exp.rolloutPct,
                            },
                            tr('Настройка сохранена'),
                          )
                        }
                      />
                      {exp.enabled ? tr('Включён') : tr('Выключен')}
                    </label>
                  </div>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      style={{ width: 84 }}
                      aria-label={tr('Процент раскатки') + ' ' + exp.key}
                      value={draftPct}
                      onChange={(e) => setRolloutDrafts({ ...rolloutDrafts, [exp.key]: e.target.value })}
                    />
                    <button
                      type="button"
                      className="secondary"
                      disabled={savingFlag}
                      onClick={() =>
                        void runAdmin(
                          {
                            action: 'featureFlag',
                            key: exp.key,
                            enabled: exp.enabled,
                            rolloutPct: Math.max(0, Math.min(100, Number(draftPct) || 0)),
                          },
                          tr('Настройка сохранена'),
                        )
                      }
                    >
                      {tr('Применить сплит')} %
                    </button>
                    <small>
                      {tr('Исключено (overrides / сотрудники и тест)')}: {exp.excludedOverrides} /{' '}
                      {exp.excludedStaffOrTest}
                    </small>
                  </div>
                  <div className="stack">
                    <small>
                      {tr('Контроль')}: {exp.control.users} {tr('уч.')} · {tr('24ч активация')}{' '}
                      {exp.control.activated24h}/{exp.control.users} (
                      {exp.control.activation24hRate ?? '—'}
                      %) · {tr('в пати')} {exp.control.partyJoined}/{exp.control.users} (
                      {exp.control.partyJoinRate ?? '—'}%) · {tr('1-я цель вып.')}{' '}
                      {exp.control.firstGoalCompleted}/{exp.control.activated} (
                      {exp.control.firstGoalCompletionRate ?? '—'}%) · {tr('вып.')}{' '}
                      {exp.control.completedGoals}/{exp.control.dueGoals} (
                      {exp.control.completionRate ?? '—'}%)
                    </small>
                    <small>
                      {tr('Эксперимент')}: {exp.treatment.users} {tr('уч.')} · {tr('24ч активация')}{' '}
                      {exp.treatment.activated24h}/{exp.treatment.users} (
                      {exp.treatment.activation24hRate ?? '—'}%) · {tr('в пати')}{' '}
                      {exp.treatment.partyJoined}/{exp.treatment.users} (
                      {exp.treatment.partyJoinRate ?? '—'}%) · {tr('1-я цель вып.')}{' '}
                      {exp.treatment.firstGoalCompleted}/{exp.treatment.activated} (
                      {exp.treatment.firstGoalCompletionRate ?? '—'}%) · {tr('вып.')}{' '}
                      {exp.treatment.completedGoals}/{exp.treatment.dueGoals} (
                      {exp.treatment.completionRate ?? '—'}%)
                    </small>
                  </div>
                  {exp.overridable && data.people.length > 0 && (
                    <div className="row" style={{ flexWrap: 'wrap' }}>
                      <select
                        aria-label={tr('Пользователь') + ' ' + exp.key}
                        value={selectedUid}
                        onChange={(e) =>
                          setOverrideUsers({ ...overrideUsers, [exp.key]: e.target.value })
                        }
                      >
                        {data.people.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name} ({u.login})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="smallBtn"
                        disabled={savingFlag}
                        onClick={() =>
                          void runAdmin(
                            { action: 'featureFlag', key: exp.key, user: selectedUid, enabled: true },
                            tr('Override сохранён'),
                          )
                        }
                      >
                        {tr('Вкл')}
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        disabled={savingFlag}
                        onClick={() =>
                          void runAdmin(
                            { action: 'featureFlag', key: exp.key, user: selectedUid, enabled: false },
                            tr('Override сохранён'),
                          )
                        }
                      >
                        {tr('Выкл')}
                      </button>
                      <button
                        type="button"
                        className="textBtn"
                        disabled={savingFlag}
                        onClick={() =>
                          void runAdmin(
                            { action: 'featureFlag', key: exp.key, user: selectedUid, enabled: null },
                            tr('Override сброшен'),
                          )
                        }
                      >
                        {tr('Сброс')}
                      </button>
                    </div>
                  )}
                  {!exp.overridable && <small>{tr('Ручные overrides запрещены политикой')}</small>}
                </div>
              )
            })}
          </div>
        )}
        {filter === 'Участники' && (
          <>
            <input
              placeholder={tr('Причина изменения доступа')}
              value={reason}
              onChange={(e) => change(e.target.value)}
            />
            {data.people
              .filter((a) => match(a.name + a.login))
              .map((a) => (
                <div key={a.id} className="row lined">
                  <div>
                    {a.name}
                    <small>{a.login}</small>
                  </div>
                  {a.id !== d.me.id && (
                    <button
                      className="secondary"
                      onClick={() => {
                        if (reason.trim().length < 3) {
                          fail(tr('Укажите причину не менее трёх символов'))
                          return
                        }
                        void runAdmin({ action: 'block', user: a.id, reason }, tr('Доступ обновлён'))
                      }}
                    >
                      {a.blocked ? tr('Разблокировать') : tr('Заблокировать')}
                    </button>
                  )}
                </div>
              ))}
          </>
        )}
        {filter === 'Настройки' &&
          (['activation', 'invites', 'reminders'] as const).map((key, i) => (
            <label className="row lined" key={key}>
              {[tr('Новые активации'), tr('Новые приглашения'), tr('Напоминания')][i]}
              <input
                type="checkbox"
                checked={d.flags[key]}
                onChange={(e) =>
                  runAdmin({ action: 'flag', key, value: e.target.checked }, tr('Настройка сохранена'))
                }
              />
            </label>
          ))}
        {filter === 'Журнал' &&
          data.logs
            .filter((l) => match(l.action + l.actor + l.target))
            .map((l, i) => (
              <div key={i} className="lined">
                {fmt(l.at, d.me.zone)} · {tr(l.action)}
                <small>
                  {l.actor} → {l.target} {l.reason}
                </small>
              </div>
            ))}
      </div>
    </div>
  )
}
