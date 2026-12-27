import { useState } from 'react'
import { Check, Orbit } from 'lucide-react'
import {
  AntParty as Users,
  AntArrowUpRight as ArrowUpRight,
  AntGoals as Flag,
  AntDeadline as Clock3,
} from './ant-icons'
import { PLAN_PRICES, TRIAL_DAYS, type Plan, type Upgrade } from '../shared'
import { locale, tr } from './language'
import { formatKzt } from './pledge'
import type { Props } from './ui'

const labels = { free: 'ANT Free', pro: 'ANT Pro', party: 'ANT Party' }
const items = {
  free: [
    'Личные обязательства и проверка другом',
    'Базовые челленджи и пати',
    '«Цена слова» без комиссии ANT',
  ],
  pro: [
    'Все возможности Free',
    'Локальный ИИ-партнёр и советы',
    'Автопроверка объёма текста',
    'Аналитика за 30 дней и сравнение периодов',
  ],
  party: [
    'Все возможности Pro',
    'Управление пати для владельца',
    'Командные челленджи от 2 до 90 дней',
    'Аналитика общих целей',
  ],
}
const icons = { free: Flag, pro: Orbit, party: Users }
export function Plans({
  props,
  initial,
  register,
}: {
  props: Props
  initial: string
  register: () => void
}) {
  const { d, open, run } = props
  const a = d.access
  const current = a?.plan ?? 'free'
  const [plan, select] = useState<Plan>(
    initial === 'party' ? 'party' : current === 'free' ? 'pro' : current,
  )
  const [confirm, ask] = useState<'trial' | 'stop' | 'order' | 'cancel' | null>(null)
  const [busy, setBusy] = useState(false)
  const price = PLAN_PRICES[plan]
  const order = a?.request
  const eligible = plan !== 'free' && a?.canOrder && (a.kind !== 'paid' || current === plan)
  const Icon = icons[plan]
  const submit = async () => {
    if (busy || !confirm) return
    setBusy(true)
    try {
      const commands = {
        trial: { action: 'startTrial', plan, accept: true },
        stop: { action: 'stopTrial' },
        order: { action: 'requestPlan', plan, price, accept: true },
        cancel: { action: 'cancelPlanRequest', id: order?.id },
      }
      const ok = await run(commands[confirm], tr('Изменения сохранены'), true)
      if (ok && confirm === 'stop') select('free')
      ask(null)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="plans stack" data-testid="plans">
      <div className="planCurrent" role="status">
        <span>
          {tr('Ваш тариф')} · <strong>{labels[current]}</strong>
        </span>
        {a?.until && (
          <span>
            {a.kind === 'trial' ? tr('Пробный доступ до') : tr('Оплачено до')}{' '}
            {new Date(a.until).toLocaleString(locale(), {
              timeZone: d.me.zone,
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
          </span>
        )}
      </div>
      <div className="tierTabs" role="group" aria-label={tr('Тарифы ANT')}>
        {(['free', 'pro', 'party'] as const).map((key) => (
          <button
            type="button"
            key={key}
            disabled={busy}
            aria-pressed={plan === key}
            onClick={() => {
              select(key)
              ask(null)
            }}
          >
            {labels[key].slice(4)}
          </button>
        ))}
      </div>
      <section className="tierCard">
        <div className="planName">
          <Icon size={21} aria-hidden="true" />
          {labels[plan]}
        </div>
        <div className="tierPrice">
          {formatKzt(price)}
          {plan !== 'free' && <small> / {tr('месяц')}</small>}
        </div>
        <ul>
          {items[plan].map((s) => (
            <li key={s}>
              <Check size={16} aria-hidden="true" />
              {tr(s)}
            </li>
          ))}
        </ul>
        {plan === 'pro' && (
          <small>{tr('Для личных текстовых целей без ставки. Денежные обещания проверяет друг.')}</small>
        )}
        {plan === 'party' && <small>{tr('Тариф владельца. Участники могут оставаться на Free.')}</small>}
      </section>
      {order && (
        <div className="planCurrent">
          <b>
            {tr('Заявка на рассмотрении')} · {labels[order.plan]} · {formatKzt(order.price)}
          </b>
          <small>
            {tr('Код заявки')} · {order.id.slice(-8)}
          </small>
          {!confirm && (
            <button type="button" className="textBtn" onClick={() => ask('cancel')}>
              {tr('Отозвать заявку')}
            </button>
          )}
        </div>
      )}
      {a?.declined && !order && (
        <small>
          {tr('Заявка на тариф отклонена')} · {labels[a.declined]}
        </small>
      )}
      {confirm ? (
        <div className="stack planConfirm">
          <b>
            {tr(
              {
                trial: 'Начать пробный период?',
                order: 'Отправить заявку на месяц?',
                stop: 'Завершить пробный период?',
                cancel: 'Отозвать заявку?',
              }[confirm],
            )}
          </b>
          <p>
            {confirm === 'trial'
              ? labels[plan] +
                ' · ' +
                tr('7 дней бесплатно один раз. Затем автоматически вернётся Free.')
              : confirm === 'stop'
                ? tr('Вы вернётесь на Free сразу. Повторный пробный период недоступен.')
                : confirm === 'order'
                  ? labels[plan] +
                    ' · ' +
                    formatKzt(price) +
                    '. ' +
                    tr(
                      'Оплата вне ANT. Подтверждение заменит пробный период месяцем доступа или продлит оплаченный срок на месяц. Автопродления нет.',
                    )
                  : tr('Текущий доступ сохранится.')}
          </p>
          <button className="primary" type="button" disabled={busy} onClick={submit}>
            {tr('Подтвердить')}
          </button>
          <button className="textBtn" type="button" disabled={busy} onClick={() => ask(null)}>
            {tr('Назад')}
          </button>
        </div>
      ) : (
        <>
          {d.me.demo ? (
            <button className="primary" type="button" onClick={register}>
              {tr('Создать профиль или войти')} <ArrowUpRight size={17} />
            </button>
          ) : (
            <>
              {plan !== 'free' && a?.canTrial && (
                <button className="primary" type="button" onClick={() => ask('trial')}>
                  {tr('Попробовать бесплатно')} · {TRIAL_DAYS} {tr('дней')}
                </button>
              )}
              {eligible && (
                <button className="secondary" type="button" onClick={() => ask('order')}>
                  {a?.kind === 'paid' ? tr('Заявка на продление') : tr('Оставить заявку')} ·{' '}
                  {formatKzt(PLAN_PRICES[plan as Upgrade])}
                </button>
              )}
              {a?.kind === 'trial' && (
                <button className="textBtn" type="button" onClick={() => ask('stop')}>
                  {tr('Завершить пробный период')}
                </button>
              )}
              {plan === 'free' && (
                <button type="button" className="secondary" onClick={() => open('new')}>
                  {tr('Новое обязательство')}
                </button>
              )}
              {d.insights && (
                <button type="button" className="secondary" onClick={() => open('insights')}>
                  {tr('ИИ-партнёр и аналитика')} <ArrowUpRight size={16} />
                </button>
              )}
              {current === 'party' && (
                <button type="button" className="secondary" onClick={() => open('teamInsights')}>
                  {tr('Командная аналитика')} <Users size={16} />
                </button>
              )}
            </>
          )}
        </>
      )}
      <small>{tr('Цены пилотные. Карта не нужна. Нет автосписаний и платы за срыв цели.')}</small>
      {a && !d.me.demo && !a.canOrder && a.kind !== 'paid' && !order && (
        <small>{tr('Платное подключение пока закрыто.')}</small>
      )}
      <div className="planFuture">
        <Clock3 size={17} aria-hidden="true" />
        <span>
          <b>ANT Coach · {tr('В планах')}</b>
          <small>{tr('Наставник и сопровождение целей')}</small>
        </span>
      </div>
    </div>
  )
}
