import { useState } from 'react'
import { Send } from 'lucide-react'
import { AntCompleted as CheckCircle2 } from './ant-icons'
import { tr } from './language'
import type { Props } from './ui'

export function TelegramSettings({ props, signIn }: { props: Props; signIn: () => void }) {
  const { d, run } = props
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [feedback, say] = useState('')
  const bot = d.telegramBot
  const connected = !!d.me.bot
  const clean = code.trim().replace(/[ -]/g, '')
  async function change(action: 'telegramConnect' | 'telegramTest' | 'telegramDisconnect') {
    if (busy) return
    setBusy(true)
    say('')
    try {
      const ok = await run(action === 'telegramConnect' ? { action, code: clean } : { action }, '', true)
      if (ok) {
        setCode('')
        say(
          action === 'telegramDisconnect'
            ? 'Доставка в Telegram отключена. Уведомления в ANT сохранены.'
            : 'Проверьте чат с ботом. Сообщение поставлено в очередь.',
        )
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="stack" data-testid="telegram-settings">
      <div className="row">
        {connected ? <CheckCircle2 className="accent" /> : <Send />}
        <b>
          {bot ? '@' + bot : 'Telegram'} · {connected ? tr('Подключено') : tr('Не подключено')}
        </b>
      </div>
      <p>
        {tr(
          'Напоминания о сроках, запросы на проверку и результаты в личном чате. Суммы, названия целей и отчёты остаются в ANT.',
        )}
      </p>
      {!bot && <p role="status">{tr('Бот пока недоступен')}</p>}
      {d.me.demo ? (
        <button className="primary" onClick={signIn}>
          {tr('Создать профиль или войти')}
        </button>
      ) : connected ? (
        <>
          <small>
            {tr(
              'Типы уведомлений и тихие часы можно изменить в профиле. Для отключения отправьте боту /stop.',
            )}
          </small>
          {bot && (
            <button className="primary" disabled={busy} onClick={() => change('telegramTest')}>
              {tr('Отправить тест в Telegram')}
            </button>
          )}
          <button className="secondary" disabled={busy} onClick={() => change('telegramDisconnect')}>
            {tr('Отключить уведомления Telegram')}
          </button>
        </>
      ) : (
        bot && (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              void change('telegramConnect')
            }}
          >
            <p>
              {tr(
                'Откройте бота и нажмите «Старт» или отправьте /connect. Вернитесь сюда и вставьте код из чата.',
              )}
            </p>
            <a
              className="secondary wide"
              target="_blank"
              rel="noopener noreferrer"
              href={'https://t.me/' + bot + '?start=notify'}
            >
              {tr('Открыть бота ↗')}
            </a>
            <label>
              {tr('Код из Telegram')}
              <input
                value={code}
                autoComplete="one-time-code"
                spellCheck={false}
                maxLength={40}
                required
                placeholder="0000 0000 0000 0000"
                onChange={(e) => {
                  setCode(e.target.value)
                  say('')
                }}
              />
            </label>
            <small>
              {tr(
                'Код действует 10 минут. Используйте только код из своего чата. Подключение не меняет способ входа в ANT.',
              )}
            </small>
            <button className="primary" disabled={busy || !/^[a-f0-9]{16}$/i.test(clean)}>
              {tr('Подключить уведомления')}
            </button>
          </form>
        )
      )}
      {feedback && <p role="status">{tr(feedback)}</p>}
    </div>
  )
}
