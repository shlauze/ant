import { useEffect, useState } from 'react'
import { Smartphone, PlusSquare } from 'lucide-react'
import {
  AntBell as Bell,
  AntCompleted as CheckCircle2,
  AntDeadline as Clock3,
  AntParty as Users,
  AntShare as Share,
  AntSettings as Settings,
} from './ant-icons'
import { android, ios, installable, isTelegram, tg } from './api'
import { tr, useLanguage } from './language'
import {
  isPushEnabled,
  notificationPermission,
  requestPushPermission,
  sendMotivationalNotification,
  setPushEnabled,
} from './push'
import './push-onboarding.css'

export function PushOnboarding({ close }: { close: () => void }) {
  const language = useLanguage()
  const [permission, setPermission] = useState(notificationPermission)
  const [enabled, setEnabled] = useState(isPushEnabled)
  const [busy, setBusy] = useState(false)
  const [testResult, setTestResult] = useState<'sent' | 'failed' | null>(null)
  const [attempted, setAttempted] = useState(false)
  const needsInstall = ios && installable()
  const embedded = isTelegram || Boolean(tg()?.initData)
  const secure = window.isSecureContext
  const denied = permission === 'denied'
  const supported = permission !== 'unsupported' && secure && !needsInstall && !embedded
  useEffect(() => {
    const sync = () => {
      setPermission(notificationPermission())
      setEnabled(isPushEnabled())
    }
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])
  async function enable() {
    if (busy || !supported || denied) return
    setBusy(true)
    setAttempted(true)
    try {
      // The browser prompt must be initiated by this explicit user gesture.
      const next = permission === 'granted' ? permission : await requestPushPermission()
      setPermission(next)
      if (next !== 'granted') return
      setPushEnabled(true)
      setEnabled(true)
      const sent = await sendMotivationalNotification(language, {
        title: 'ANT',
        phrase: tr('Уведомления подключены. Вы готовы держать слово!'),
        tag: 'ant-push-onboarding-test',
      })
      setTestResult(sent ? 'sent' : 'failed')
    } finally {
      setBusy(false)
    }
  }
  const ready = supported && permission === 'granted' && enabled
  return (
    <div className="pushOnboarding stack" data-testid="push-onboarding">
      <div className="pushOnboardingIntro">
        <span className="pushOnboardingMark" aria-hidden="true">
          {ready ? <CheckCircle2 size={28} /> : <Bell size={28} />}
        </span>
        <div>
          <h3>{ready ? tr('Уведомления включены') : tr('Не пропускайте важное')}</h3>
          <p>
            {tr(
              'ANT поможет вовремя вернуться к целям, когда приложение открыто. Без спама — настройки всегда можно изменить.',
            )}
          </p>
        </div>
      </div>
      {!ready && (
        <div className="pushOnboardingBenefits">
          <span>
            <Clock3 size={17} aria-hidden="true" /> {tr('Напоминания о сроках')}
          </span>
          <span>
            <Users size={17} aria-hidden="true" /> {tr('Проверки друзей')}
          </span>
        </div>
      )}
      {embedded ? (
        <div className="pushOnboardingGuide">
          <b>
            <Smartphone size={18} aria-hidden="true" /> {tr('Откройте ANT в браузере')}
          </b>
          <p>
            {tr(
              'В меню Telegram выберите «Открыть в браузере». Войдите в ANT и откройте Профиль → Push-уведомления и мотивация → Инструкция по уведомлениям.',
            )}
          </p>
        </div>
      ) : needsInstall ? (
        <div className="pushOnboardingGuide">
          <b>
            <Smartphone size={18} aria-hidden="true" /> {tr('iPhone и iPad • iOS 16.4 или новее')}
          </b>
          <ol>
            <li>
              <Share size={17} aria-hidden="true" />
              <span>{tr('Откройте ANT в Safari и нажмите «Поделиться».')}</span>
            </li>
            <li>
              <PlusSquare size={17} aria-hidden="true" />
              <span>{tr('Выберите «На экран Домой» и нажмите «Добавить».')}</span>
            </li>
            <li>
              <Bell size={17} aria-hidden="true" />
              <span>
                {tr(
                  'Откройте ANT с экрана Домой. В профиле откройте инструкцию и разрешите уведомления.',
                )}
              </span>
            </li>
          </ol>
        </div>
      ) : !secure || permission === 'unsupported' ? (
        <div className="pushOnboardingGuide" role="status">
          <b>
            <Settings size={18} aria-hidden="true" /> {tr('Уведомления здесь недоступны')}
          </b>
          <p>
            {tr(
              'Откройте ANT по HTTPS в современном браузере с поддержкой уведомлений. На iPhone и iPad используйте веб-приложение с экрана Домой.',
            )}
          </p>
        </div>
      ) : denied ? (
        <div className="pushOnboardingGuide" role="status">
          <b>
            <Settings size={18} aria-hidden="true" /> {tr('Разрешение заблокировано')}
          </b>
          <p>
            {ios
              ? tr(
                  'Откройте Настройки → Уведомления → ANT и разрешите уведомления. Вернитесь в ANT и откройте инструкцию снова.',
                )
              : tr(
                  'Откройте настройки сайта рядом с адресной строкой, разрешите уведомления и проверьте, что они разрешены в системных настройках устройства.',
                )}
          </p>
        </div>
      ) : !ready ? (
        <div className="pushOnboardingGuide">
          <b>
            <Bell size={18} aria-hidden="true" /> {android ? tr('На Android') : tr('В браузере')}
          </b>
          <ol>
            <li>{tr('Нажмите «Включить уведомления» ниже.')}</li>
            <li>{tr('Выберите «Разрешить» в окне браузера.')}</li>
            <li>{tr('ANT отправит тестовое уведомление.')}</li>
          </ol>
        </div>
      ) : null}
      {attempted && permission === 'default' && !busy && (
        <p className="pushOnboardingStatus" role="status">
          {tr('Разрешение не выдано. Можно повторить или продолжить без уведомлений.')}
        </p>
      )}
      {testResult && (
        <p className="pushOnboardingStatus" role="status">
          {testResult === 'sent'
            ? tr('Тестовое уведомление отправлено')
            : tr('Разрешение получено. Проверить доставку можно в профиле.')}
        </p>
      )}
      <p className="pushOnboardingFootnote">
        {tr('Фоновая доставка при полностью закрытом ANT пока не настроена.')}
      </p>
      <div className="pushOnboardingActions">
        {supported && !denied && !ready ? (
          <button type="button" className="primary wide" disabled={busy} onClick={enable}>
            <Bell size={18} aria-hidden="true" />{' '}
            {busy ? tr('Проверяем разрешение…') : tr('Включить уведомления')}
          </button>
        ) : (
          <button type="button" className="primary wide" onClick={close}>
            {ready ? tr('Продолжить') : tr('Понятно')}
          </button>
        )}
        {!ready && (
          <button type="button" className="secondary wide" onClick={close}>
            {tr('Не сейчас')}
          </button>
        )}
      </div>
      <small>{tr('Настройки доступны в профиле в любое время.')}</small>
    </div>
  )
}
