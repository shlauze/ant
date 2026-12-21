import { useState } from 'react'
import { PLAN_PRICES, type PlanAdmin } from '../shared'
import type { Run } from './ui'
import { tr, locale } from './language'
import { formatKzt } from './pledge'

export function PlanPanel({ summary: a, run }: { summary: PlanAdmin; run: Run }) {
  const [active, setActive] = useState(10000)
  const [conversion, setConversion] = useState(5)
  const [share, setShare] = useState(0)
  const [checked, check] = useState('')
  const [busy, setBusy] = useState(false)
  const subscribers = a.pro + a.party
  const forecast = Math.round((active * conversion) / 100)
  const party = Math.round((forecast * share) / 100)
  const monthly = (forecast - party) * PLAN_PRICES.pro + party * PLAN_PRICES.party
  async function decide(order: PlanAdmin['requests'][number], received: boolean) {
    if (busy || (received && checked !== order.id)) return
    setBusy(true)
    try {
      if (
        await run(
          {
            action: 'decidePlan',
            user: order.user,
            plan: order.plan,
            id: order.id,
            price: order.price,
            decision: received ? 'activate' : 'decline',
            received,
          },
          tr('Изменения сохранены'),
          true,
        )
      )
        check('')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="planAdmin stack pad panel" data-testid="plan-admin">
      <h2>{tr('Подписки')}</h2>
      <div className="planStats">
        {[
          ['MRR', formatKzt(a.mrr)],
          ['ANT Pro', a.pro],
          ['ANT Party', a.party],
          [tr('Пробный доступ'), a.trials],
          [tr('Пробовали'), a.trialUsers],
          [tr('Оставляли заявку'), a.orders],
          [tr('Платят сейчас'), subscribers + ' / ' + a.users],
          [tr('Доля платящих'), a.users ? ((100 * subscribers) / a.users).toFixed(1) + '%' : '—'],
        ].map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <b>{v}</b>
          </div>
        ))}
      </div>
      <small>
        {tr(
          'MRR по активным оплаченным тарифам. В выборке только личные профили без сотрудников, тестовых и заблокированных аккаунтов. Переводы между людьми не учитываются.',
        )}
      </small>
      <h3>
        {tr('Заявки')} · {a.requests.length}
      </h3>
      {a.requests.map((order) => (
        <div key={order.id} className="stack tierCard">
          <b>
            {order.name} · @{order.login}
          </b>
          <div>
            {order.plan === 'pro' ? 'ANT Pro' : 'ANT Party'} · {formatKzt(order.price)} ·{' '}
            {new Date(order.at).toLocaleDateString(locale())}
          </div>
          <small>
            {tr('Код заявки')} · {order.id.slice(-8)}
          </small>
          <label className="check">
            <input
              type="checkbox"
              checked={checked === order.id}
              onChange={(e) => check(e.target.checked ? order.id : '')}
            />
            {tr('Проверил оплату вне ANT и подтверждаю получение полной суммы')}
          </label>
          <button
            type="button"
            className="primary"
            disabled={busy || checked !== order.id}
            onClick={() => decide(order, true)}
          >
            {tr('Активировать на месяц')}
          </button>
          <button
            type="button"
            className="textBtn"
            disabled={busy || checked === order.id}
            onClick={() => decide(order, false)}
          >
            {tr('Отклонить заявку')}
          </button>
        </div>
      ))}
      <h3>{tr('Сценарий выручки')}</h3>
      <small>{tr('Прогноз до расходов по вашим допущениям. Не входит в фактический MRR.')}</small>
      <label>
        {tr('Активные пользователи')}
        <input
          type="number"
          min={0}
          max={100000000}
          step={1}
          value={active || ''}
          onChange={(e) =>
            setActive(Math.max(0, Math.min(100000000, Math.floor(Number(e.target.value) || 0))))
          }
        />
      </label>
      <label>
        {tr('Конверсия в оплату')} · {conversion}%
        <input
          type="range"
          min={0}
          max={100}
          step={0.1}
          value={conversion}
          onChange={(e) => setConversion(Number(e.target.value))}
        />
      </label>
      <label>
        {tr('Доля Party среди платящих')} · {share}%
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={share}
          onChange={(e) => setShare(Number(e.target.value))}
        />
      </label>
      <div className="planStats" aria-live="polite">
        <div>
          <small>{tr('Платящие пользователи')}</small>
          <b>{forecast}</b>
        </div>
        <div>
          <small>{tr('За месяц')}</small>
          <b>{formatKzt(monthly)}</b>
        </div>
        <div>
          <small>{tr('За год')}</small>
          <b>{formatKzt(monthly * 12)}</b>
        </div>
      </div>
    </section>
  )
}
