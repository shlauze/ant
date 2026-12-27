import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { PresetPicker, StreakProgress, MilestoneVisual, pledgePresets } from '../src/open-ui-patterns'
import '../src/fonts.css'
import '../src/style.css'
import './lab.css'

const format = (n: number) => new Intl.NumberFormat('ru-RU').format(n) + ' ₸'
function Lab() {
  const [amount, setAmount] = useState(3000)
  const [day, setDay] = useState(4)
  const [milestone, setMilestone] = useState(7)
  const [replay, setReplay] = useState(0)
  const [light, setLight] = useState(false)
  function theme() {
    document.documentElement.dataset.theme = light ? 'dark' : 'light'
    setLight(!light)
  }
  return (
    <main className="lab">
      <header className="labHeader">
        <div>
          <div className="labBrand">ANT / Design Lab</div>
          <h1>Интерактивные паттерны</h1>
          <p>Демо-данные. Компоненты используются в ANT.</p>
        </div>
        <button className="secondary" type="button" onClick={theme}>
          {light ? 'Тёмная тема' : 'Светлая тема'}
        </button>
      </header>
      <div className="labGrid">
        <section className="panel pad stack">
          <h2>Цена слова</h2>
          <p className="labMetric">{format(amount)}</p>
          <PresetPicker
            values={pledgePresets}
            value={amount}
            label="Сумма в тенге"
            format={format}
            onChange={setAmount}
          />
          <label className="taskLine">
            <span>Своя сумма (₸)</span>
            <input
              type="number"
              min="0"
              className="pledgeAmountInput"
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
            />
          </label>
          <a
            className="labReference"
            href="https://github.com/21ar/open-ui/blob/main/guides/references/1551272824/DESIGN.md"
          >
            Amie · референс
          </a>
        </section>
        <section className="panel pad stack">
          <h2>Серия дней</h2>
          <StreakProgress current={day} target={7} label="Следующая веха" />
          <div className="row">
            <button
              type="button"
              className="secondary"
              disabled={day === 0}
              onClick={() => setDay((d) => d - 1)}
            >
              − День
            </button>
            <button
              type="button"
              className="secondary"
              disabled={day === 7}
              onClick={() => setDay((d) => d + 1)}
            >
              + День
            </button>
          </div>
          <a
            className="labReference"
            href="https://github.com/21ar/open-ui/blob/main/guides/references/1961521810/DESIGN.md"
          >
            Bevel · референс
          </a>
        </section>
        <section className="panel pad stack">
          <h2>Новая веха</h2>
          <MilestoneVisual key={`${milestone}-${replay}`} milestone={milestone} daysLabel="дней подряд" />
          <div className="labMilestones" role="group" aria-label="Выбрать веху">
            {[7, 30, 100].map((days) => (
              <button key={days} type="button" className="secondary" aria-pressed={days === milestone}
                onClick={() => setMilestone(days)}>
                {days} дней
              </button>
            ))}
          </div>
          <button type="button" className="primary wide" onClick={() => setReplay((r) => r + 1)}>
            Повторить анимацию
          </button>
          <a
            className="labReference"
            href="https://github.com/21ar/open-ui/blob/main/guides/references/1867704791/DESIGN.md"
          >
            Duolingo · референс
          </a>
        </section>
      </div>
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Lab />)
