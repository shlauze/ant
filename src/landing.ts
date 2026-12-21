import './fonts.css'
import './landing.css'

type Lang = 'RU' | 'EN' | 'KZ'
type ModeKey = 'solo' | 'friend' | 'party'

const COPY: Record<Lang, Record<string, string>> = {
  RU: {
    nav_how: 'Как работает',
    nav_modes: 'Режимы',
    nav_privacy: 'Приватность',
    nav_faq: 'Вопросы',
    nav_open: 'Открыть ANT',
    hero_eyebrow: 'ANT · Проверка другом',
    hero_l1: 'Не откладывай.',
    hero_l2: 'Обязуйся.',
    hero_l3: 'Сделай',
    hero_lead:
      'Поставьте срок и выберите друга, который проверит результат. Можно начать бесплатно или указать «Цену слова» в тенге.',
    hero_cta_demo: 'Начать бесплатно',
    hero_cta_reg: 'Создать профиль',
    hero_note: 'Демо открывается сразу без регистрации · RU, KZ, EN · Работает как PWA и в Telegram',
    tel_next: 'Ближайший срок',
    tel_week: 'Дисциплина недели',
    tel_party: 'Команда · 8 из 12',
    how_tag: '01 · Подход',
    how_title: 'Не очередной список галочек.',
    how_sub:
      'В обычных трекерах легко сдвинуть задачу на завтра без следа. В ANT каждое обещание имеет понятный срок, критерий результата и историю — но без стыда и давления.',
    how_1_t: 'Понятный срок и критерий',
    how_1_p:
      'Задайте задачу за 30 секунд: разовая или по расписанию, с точным временем в вашем часовом поясе.',
    how_2_t: 'Настоящее подтверждение',
    how_2_p:
      'Отправьте текст, ссылку, фото или PDF до дедлайна. Друг проверит отчёт и рассмотрит апелляцию, если вы не согласны с решением.',
    how_3_t: 'Спокойная социальная опора',
    how_3_p:
      'Небольшая пати 2–8 человек, групповые обязательства, челленджи 7–30 дней и поддержка без шума.',
    modes_tag: '02 · Режимы',
    modes_title: 'Выберите уровень поддержки.',
    m_solo: 'Цена слова',
    m_friend: 'Друг',
    m_party: 'Пати',
    mm_verify: 'Проверка',
    mm_group: 'Формат',
    mm_privacy: 'Видимость',
    mm_cost: 'Участие',
    mm_free: 'Сумма по желанию',
    priv_tag: '03 · Ритм и границы',
    priv_title: 'Поддерживает темп. Не нарушает личное.',
    priv_sub:
      'Уведомления уважают тихие часы и подавляются, если шаг уже сделан. Приватность настраивается для каждой цели отдельно.',
    pl_1: 'Только я',
    pl_2: 'Партнёр',
    pl_3: 'Друзья',
    pl_4: 'Пати',
    pl_5: 'По ссылке',
    rh_title: 'Последние 14 дней',
    rh_milestones: 'Вехи: 3 · 7 · 14 · 30 · 100',
    ps_title: 'ANT · Фокус дня',
    ps_body:
      'Один честный шаг сегодня сильнее идеального плана на потом. Не более 1 фразы в день, тихие часы соблюдаются.',
    pr_1: 'Скрытие провалов и названий целей от других участников',
    pr_2: 'Полная блокировка нежелательных контактов во всех разделах',
    pr_3: 'Еженедельный отчёт с фактами и 1–2 спокойными советами',
    av_label: 'Фирменные аватары ANT',
    faq_tag: '04 · Вопросы',
    faq_title: 'Коротко и честно о пилоте.',
    faq_1_q: 'Есть ли оплаты, залоги или штрафы?',
    faq_1_a:
      'ANT Free включает проверку другом и «Цену слова». При срыве вы сами переводите деньги получателю и прикладываете чек. ANT не берёт комиссию. Дополнительно можно подключить Pro за 990 ₸ или Party за 2 490 ₸ в месяц. Первые 7 дней одного из тарифов можно попробовать бесплатно. Автосписаний нет.',
    faq_2_q: 'Нужен ли Telegram, чтобы пользоваться?',
    faq_2_a:
      'Нет. Приложение работает в любом современном браузере на телефоне и компьютере, а при подключении бота уведомления удобно получать и в Telegram.',
    faq_3_q: 'Кто увидит мои отчёты и провалы?',
    faq_3_a:
      'Отчёт доступен вам, назначенному другу и администратору. Решение принимает друг. Для пати можно скрыть название цели и факт срыва.',
    faq_4_q: 'Что будет, если я пропущу день?',
    faq_4_a:
      'Без стыда и угроз. Для серии предусмотрена заморозка 1 раз в неделю, а в челленджах — отдельная заморозка, чтобы спокойно вернуться к ритму.',
    faq_5_q: 'Как работают push-уведомления?',
    faq_5_a:
      'Запрос разрешения появляется только по вашему клику. Работают тихие часы, лимит частоты и подавление напоминаний, когда дневной шаг уже выполнен.',
    cta_title: 'Держи слово.',
    cta_sub: 'Попробуйте демо за секунду или создайте профиль и соберите первую пати.',
    cta_open: 'Открыть ANT',
    cta_reg: 'Зарегистрироваться',
    foot_note: 'Пилот 18+. Все переводы проходят вне ANT.',
    foot_app: 'Перейти в приложение ↗',
  },
  EN: {
    nav_how: 'How it works',
    nav_modes: 'Modes',
    nav_privacy: 'Privacy',
    nav_faq: 'FAQ',
    nav_open: 'Open ANT',
    hero_eyebrow: 'ANT · Friend review',
    hero_l1: 'Stop postponing.',
    hero_l2: 'Commit.',
    hero_l3: 'Deliver',
    hero_lead:
      'Set a deadline and choose a friend to check your result. Start for free or add a voluntary pledge in tenge.',
    hero_cta_demo: 'Try free demo',
    hero_cta_reg: 'Create profile',
    hero_note: 'Instant demo without signup · RU, KZ, EN · Works as PWA and in Telegram',
    tel_next: 'Next deadline',
    tel_week: 'Weekly discipline',
    tel_party: 'Party · 8 of 12',
    how_tag: '01 · Approach',
    how_title: 'Not another checklist app.',
    how_sub:
      'In typical trackers, tasks silently slide to tomorrow. In ANT, every promise carries a deadline, proof criteria, and clear history — without shame or pressure.',
    how_1_t: 'Clear deadline and outcome',
    how_1_p: 'Create a one-off or recurring commitment in 30 seconds in your own timezone.',
    how_2_t: 'Real verification',
    how_2_p:
      'Submit text, a link, a photo or a PDF on time. Your friend reviews the proof and any appeal.',
    how_3_t: 'Calm social backing',
    how_3_p: 'Small parties of 2–8, group commitments, 7–30 day challenges, and quiet support.',
    modes_tag: '02 · Modes',
    modes_title: 'Choose your accountability level.',
    m_solo: 'Pledge',
    m_friend: 'Friend',
    m_party: 'Party',
    mm_verify: 'Verification',
    mm_group: 'Group size',
    mm_privacy: 'Visibility',
    mm_cost: 'Access',
    mm_free: 'Optional amount',
    priv_tag: '03 · Rhythm & boundaries',
    priv_title: 'Keeps momentum. Respects privacy.',
    priv_sub:
      'Notifications respect quiet hours and suppress when today is already done. Privacy is controlled per commitment.',
    pl_1: 'Only me',
    pl_2: 'Partner',
    pl_3: 'Friends',
    pl_4: 'Party',
    pl_5: 'By link',
    rh_title: 'Last 14 days',
    rh_milestones: 'Milestones: 3 · 7 · 14 · 30 · 100',
    ps_title: 'ANT · Daily focus',
    ps_body:
      'One honest step today beats a perfect plan for later. Max 1 note a day, quiet hours enforced.',
    pr_1: 'Hide failures and goal titles from other members',
    pr_2: 'Full blocking across feeds, invites, and leaderboards',
    pr_3: 'Sunday weekly report with honest stats and 1–2 calm tips',
    av_label: 'Signature ANT avatars',
    faq_tag: '04 · FAQ',
    faq_title: 'Straight answers about the pilot.',
    faq_1_q: 'Are there any payments, stakes, or fines?',
    faq_1_a:
      'ANT Free includes friend review and pledges. If you miss a pledged goal, you transfer the money directly and attach a receipt. ANT takes no commission. Optional plans cost 990 ₸ for Pro and 2,490 ₸ for Party per month. Try one plan free for 7 days. No automatic charges.',
    faq_2_q: 'Do I need Telegram to use ANT?',
    faq_2_a:
      'No. ANT runs smoothly in any modern phone or desktop browser, with optional Telegram bot alerts.',
    faq_3_q: 'Who can see my reports and missed goals?',
    faq_3_a:
      'You, your assigned friend and an administrator can see the report. The friend makes the decision. You can hide the title and failed attempts from your party.',
    faq_4_q: 'What happens if I miss a day?',
    faq_4_a:
      'No guilt trips. Streaks include 1 weekly freeze, and challenges include a freeze so you can return calmly.',
    faq_5_q: 'How do push notifications work?',
    faq_5_a:
      'Opt-in only on click. Quiet hours, strict frequency caps, and smart suppression when you finish early.',
    cta_title: 'Keep your word.',
    cta_sub: 'Explore the instant demo or create your profile and start a party.',
    cta_open: 'Open ANT',
    cta_reg: 'Register',
    foot_note: '18+ pilot. All transfers happen outside ANT.',
    foot_app: 'Go to app ↗',
  },
  KZ: {
    nav_how: 'Қалай жұмыс істейді',
    nav_modes: 'Режимдер',
    nav_privacy: 'Құпиялық',
    nav_faq: 'Сұрақтар',
    nav_open: 'ANT ашу',
    hero_eyebrow: 'ANT · Досыңыз тексереді',
    hero_l1: 'Кейінге қалдырма.',
    hero_l2: 'Уәде бер.',
    hero_l3: 'Орында',
    hero_lead:
      'Мерзім қойып, нәтижені тексеретін досыңызды таңдаңыз. Тегін бастаңыз немесе уәдеңіздің құнын теңгемен белгілеңіз.',
    hero_cta_demo: 'Тегін бастау',
    hero_cta_reg: 'Профиль ашу',
    hero_note: 'Демо тіркелусіз бірден ашылады · RU, KZ, EN · PWA және Telegram',
    tel_next: 'Жақын мерзім',
    tel_week: 'Апта тәртібі',
    tel_party: 'Команда · 12-ден 8',
    how_tag: '01 · Тәсіл',
    how_title: 'Жай ғана тапсырмалар тізімі емес.',
    how_sub:
      'Әдеттегі трекерде мақсатты ертеңге ізсіз жылжыту оңай. ANT-та әр уәденің нақты мерзімі, критерийі және тарихы бар — ұят пен қысымсыз.',
    how_1_t: 'Нақты мерзім мен критерий',
    how_1_p: 'Бір реттік немесе қайталанатын міндеттемені өз уақыт белдеуіңізде 30 секундта бастаңыз.',
    how_2_t: 'Шынайы растау',
    how_2_p:
      'Мерзімге дейін мәтін, сілтеме, фото немесе PDF жіберіңіз. Есеп пен шағымды досыңыз қарайды.',
    how_3_t: 'Сабырлы әлеуметтік қолдау',
    how_3_p: '2–8 адамдық шағын пати, топтық міндеттемелер және 7–30 күндік челлендждер.',
    modes_tag: '02 · Режимдер',
    modes_title: 'Қолдау деңгейін таңдаңыз.',
    m_solo: 'Сөздің құны',
    m_friend: 'Дос',
    m_party: 'Пати',
    mm_verify: 'Тексеру',
    mm_group: 'Көлем',
    mm_privacy: 'Көрінуі',
    mm_cost: 'Қатысу',
    mm_free: 'Сома ерікті',
    priv_tag: '03 · Ырғақ пен шекара',
    priv_title: 'Қарқынды қолдайды. Жеке кеңістікті сақтайды.',
    priv_sub:
      'Хабарламалар тыныш сағаттарды сақтайды және бүгінгі қадам орындалса мазаламайды. Құпиялық әр мақсатқа бөлек бапталады.',
    pl_1: 'Тек мен',
    pl_2: 'Серіктес',
    pl_3: 'Достар',
    pl_4: 'Пати',
    pl_5: 'Сілтемемен',
    rh_title: 'Соңғы 14 күн',
    rh_milestones: 'Межелер: 3 · 7 · 14 · 30 · 100',
    ps_title: 'ANT · Күн фокусы',
    ps_body:
      'Бүгінгі бір адал қадам мінсіз жоспардан күштірек. Күніне ең көбі 1 фраза, тыныш сағаттар сақталады.',
    pr_1: 'Сәтсіздіктер мен мақсат атауларын жасыру',
    pr_2: 'Барлық бөлімдерде қажетсіз контактілерді бұғаттау',
    pr_3: 'Жексенбідегі нақты есеп және 1–2 сабырлы кеңес',
    av_label: 'ANT фирмалық аватарлары',
    faq_tag: '04 · Сұрақтар',
    faq_title: 'Пилот туралы қысқаша.',
    faq_1_q: 'Төлемдер, кепілдік немесе айыппұл бар ма?',
    faq_1_a:
      'ANT Free тарифіне достың тексеруі мен «Сөз құны» кіреді. Мақсатты орындамасаңыз, ақшаны алушыға өзіңіз аударып, түбіртекті тіркейсіз. ANT комиссия алмайды. Қаласаңыз, айына 990 ₸ төлеп Pro немесе 2 490 ₸ төлеп Party тарифіне қосыла аласыз. Бір тарифті 7 күн тегін сынап көріңіз. Автоматты төлем жоқ.',
    faq_2_q: 'Қолдану үшін Telegram міндетті ме?',
    faq_2_a:
      'Жоқ. Қосымша кез келген заманауи браузерде жұмыс істейді, ал Telegram боты хабарламаларға ыңғайлы.',
    faq_3_q: 'Есептерім мен өткізіп алған істерімді кім көреді?',
    faq_3_a:
      'Есепті өзіңіз, таңдаған досыңыз және әкімші көре алады. Шешімді досыңыз қабылдайды. Мақсат атауы мен сәтсіздікті патиден жасыра аласыз.',
    faq_4_q: 'Бір күнді өткізіп алсам не болады?',
    faq_4_a:
      'Ұят пен қысым жоқ. Аптасына 1 рет серияны қатыру мүмкіндігі бар — ырғаққа сабырмен оралуға болады.',
    faq_5_q: 'Push-хабарламалар қалай жұмыс істейді?',
    faq_5_a:
      'Рұқсат тек сіздің батырма басуыңыздан кейін сұралады. Тыныш сағаттар мен жиілік шектеуі сақталады.',
    cta_title: 'Сөзіңде тұр.',
    cta_sub: 'Демоны бір секундта көріңіз немесе профиль ашып, алғашқы патиді жинаңыз.',
    cta_open: 'ANT ашу',
    cta_reg: 'Тіркелу',
    foot_note: '18+ пилот. Аударымдар ANT-тен тыс жасалады.',
    foot_app: 'Қосымшаға өту ↗',
  },
}

const MODES: Record<
  Lang,
  Record<
    ModeKey,
    {
      badge: string
      heading: string
      desc: string
      points: string[]
      verify: string
      size: string
      privacy: string
    }
  >
> = {
  RU: {
    solo: {
      badge: 'Цена слова · ₸',
      heading: 'Что вы обещаете, если не успеете?',
      desc: 'Выберите друга для проверки и сумму, например 3 000 ₸. Если выполните цель вовремя и друг подтвердит результат, переводить ничего не нужно.',
      points: [
        'Получателем может быть друг, участник пати или фонд',
        'При пропуске срока есть 48 часов на апелляцию',
        'Переводите напрямую и прикладываете чек. Получение подтверждают вручную',
      ],
      verify: 'Друг',
      size: 'Разовая цель',
      privacy: 'По настройкам цели',
    },
    friend: {
      badge: 'Friend · Accountability Partner',
      heading: 'Обещание, которое слышит один близкий человек',
      desc: 'Назначьте друга проверяющим или выберите постоянного партнёра ответственности. Поддержка и честный комментарий вместо контроля.',
      points: [
        'Приглашение по защищённой ссылке с правилом конфликта интересов',
        'Друг проверяет фото, PDF, ссылку или текст',
        'Если друг не ответил за сутки, для бесплатной цели можно выбрать другого',
      ],
      verify: 'Друг или партнёр',
      size: '2 человека',
      privacy: 'Партнёр / выбранные цели',
    },
    party: {
      badge: 'Party · Group & Challenges',
      heading: 'Небольшая команда, где легче дойти до конца',
      desc: 'От 2 до 8 участников, групповые обязательства (flexible / min N / all-or-nothing), челленджи 7–30 дней и живая лента поддержки.',
      points: [
        'Напоминание отстающим не чаще 1 раза в сутки',
        'Заморозка в серии и приватный лидерборд',
        'Выход участника честно разделяет личный и командный результат',
      ],
      verify: 'Команда / личный Proof',
      size: '2–8 участников',
      privacy: 'Участники пати + фильтры',
    },
  },
  EN: {
    solo: {
      badge: 'Pledge · ₸',
      heading: 'What if you miss your deadline?',
      desc: 'Choose a friend to review your goal and set an amount, such as 3,000 ₸. If they confirm your timely result, no transfer is needed.',
      points: [
        'Choose a friend, party member or charity as recipient',
        'Appeal within 48 hours of a missed deadline',
        'Transfer directly and attach a receipt for manual confirmation',
      ],
      verify: 'Friend',
      size: 'One-time goal',
      privacy: 'Goal settings',
    },
    friend: {
      badge: 'Friend · Accountability Partner',
      heading: 'A promise witnessed by one trusted peer',
      desc: 'Assign a friend to verify or pair with an accountability partner for calm comments and real follow-through.',
      points: [
        'Protected invite links with conflict-of-interest checks',
        'A friend checks the proof you submit',
        'For free goals, reassign after a day without a review',
      ],
      verify: 'Friend or partner',
      size: '2 people',
      privacy: 'Partner / selected goals',
    },
    party: {
      badge: 'Party · Group & Challenges',
      heading: 'A small team built to finish together',
      desc: '2–8 members, group commitments (flexible / min N / all-or-nothing), 7–30 day challenges, and calm team reactions.',
      points: [
        'Nudge lag capped at once per day per person',
        'Weekly streak freeze and privacy-aware leaderboard',
        'Leaving cleanly separates individual and team outcomes',
      ],
      verify: 'Team / personal proof',
      size: '2–8 members',
      privacy: 'Party members + overrides',
    },
  },
  KZ: {
    solo: {
      badge: 'Сөздің құны · ₸',
      heading: 'Үлгермесеңіз, қандай уәде бересіз?',
      desc: 'Тексеретін досыңыз бен соманы таңдаңыз, мысалы 3 000 ₸. Досыңыз уақытында орындағаныңызды растаса, ақша аударудың қажеті жоқ.',
      points: [
        'Алушы ретінде досыңызды, пати мүшесін немесе қорды таңдаңыз',
        'Мерзім өтіп кетсе, 48 сағат ішінде шағым бере аласыз',
        'Ақшаны тікелей аударып, түбіртекті тіркеңіз. Түскенін адам растайды',
      ],
      verify: 'Дос',
      size: 'Бір реттік мақсат',
      privacy: 'Мақсат баптаулары',
    },
    friend: {
      badge: 'Friend · Accountability Partner',
      heading: 'Сенімді досыңыз қолдайтын уәде',
      desc: 'Досыңызды тексеруші етіп тағайындаңыз немесе жауапкершілік серіктесін таңдаңыз.',
      points: [
        'Қауіпсіз сілтеме арқылы шақыру',
        'Фото, PDF, сілтеме не мәтінді досыңыз тексереді',
        'Досыңыз бір тәулікте жауап бермесе, тегін мақсатқа басқа досыңызды таңдаңыз',
      ],
      verify: 'Дос не серіктес',
      size: '2 адам',
      privacy: 'Серіктес / таңдалған мақсаттар',
    },
    party: {
      badge: 'Party · Group & Challenges',
      heading: 'Соңына дейін жетуге оңай шағын команда',
      desc: '2–8 қатысушы, топтық міндеттемелер, 7–30 күндік челлендждер және қолдау лентасы.',
      points: [
        'Еске салу күніне 1 реттен жиі емес',
        'Қатыру (freeze) және құпиялықты ескеретін рейтинг',
        'Топтан шыққанда жеке және топтық нәтиже бөлек саналады',
      ],
      verify: 'Команда / жеке есеп',
      size: '2–8 қатысушы',
      privacy: 'Пати қатысушылары',
    },
  },
}

let lang: Lang = (() => {
  try {
    const saved = localStorage.getItem('ant.lang')
    if (saved === 'EN' || saved === 'KZ' || saved === 'RU') return saved
  } catch {}
  return 'RU'
})()
let mode: ModeKey = 'solo'

function applyLang(next: Lang) {
  lang = next
  try {
    localStorage.setItem('ant.lang', next)
  } catch {}
  document.documentElement.lang = next === 'EN' ? 'en-GB' : next === 'KZ' ? 'kk-KZ' : 'ru-RU'
  const codeEl = document.getElementById('langCode')
  if (codeEl) codeEl.textContent = next
  const sel = document.getElementById('langSelect') as HTMLSelectElement | null
  if (sel) sel.value = next
  const dict = COPY[next]
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const key = el.dataset.i18n
    if (key && dict[key]) el.textContent = dict[key]
  }
  renderMode(mode, false)
}

function updateModeRail() {
  const rail = document.getElementById('modeRail')
  const active = document.querySelector<HTMLButtonElement>(`.modeTabs button[data-mode="${mode}"]`)
  if (!rail || !active) return
  rail.style.width = active.offsetWidth + 'px'
  rail.style.transform = `translate3d(${active.offsetLeft}px, 0, 0)`
}

function renderMode(next: ModeKey, animate = true) {
  mode = next
  for (const btn of document.querySelectorAll<HTMLButtonElement>('.modeTabs button')) {
    btn.setAttribute('aria-selected', btn.dataset.mode === next ? 'true' : 'false')
  }
  updateModeRail()
  const panel = document.getElementById('modePanel')
  const data = MODES[lang][next]
  const write = () => {
    const badge = document.getElementById('modeBadge')
    const heading = document.getElementById('modeHeading')
    const desc = document.getElementById('modeDesc')
    const points = document.getElementById('modePoints')
    const verify = document.getElementById('modeVerify')
    const size = document.getElementById('modeSize')
    const privacy = document.getElementById('modePrivacy')
    if (badge) badge.textContent = data.badge
    if (heading) heading.textContent = data.heading
    if (desc) desc.textContent = data.desc
    if (verify) verify.textContent = data.verify
    if (size) size.textContent = data.size
    if (privacy) privacy.textContent = data.privacy
    if (points) {
      points.replaceChildren(
        ...data.points.map((text) => {
          const li = document.createElement('li')
          li.textContent = text
          return li
        }),
      )
    }
    panel?.classList.remove('swapping')
  }
  if (animate && panel && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    panel.classList.add('swapping')
    setTimeout(write, 90)
  } else {
    write()
  }
}

function applyTheme(theme: string) {
  const resolved = theme === 'light' ? 'light' : 'dark'
  document.documentElement.dataset.theme = resolved
  try {
    localStorage.setItem('ant.theme', resolved)
  } catch {}
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', resolved === 'light' ? '#f4f5f3' : '#090a0a')
}

function initHeatGrid() {
  const grid = document.getElementById('heatGrid')
  if (!grid) return
  const pattern = [1, 1, 0, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 0]
  const baseDay = 6
  grid.replaceChildren(
    ...pattern.map((state, i) => {
      const cell = document.createElement('div')
      cell.className = 'heatItem' + (state === 1 ? ' on' : state === 2 ? ' miss' : '')
      cell.textContent = String(baseDay + i)
      return cell
    }),
  )
}

function initScrollEffects() {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const reveals = document.querySelectorAll('.reveal')
  if (reduced || !('IntersectionObserver' in window)) {
    reveals.forEach((el) => el.classList.add('is-in'))
    return
  }
  const obs = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          e.target.classList.add('is-in')
          obs.unobserve(e.target)
        }
      }
    },
    { threshold: 0.14 },
  )
  reveals.forEach((el) => obs.observe(el))

  const bar = document.getElementById('scrollBar')
  const stage = document.querySelector<HTMLElement>('.mascotStage')
  let ticking = false
  const onScroll = () => {
    if (ticking) return
    ticking = true
    requestAnimationFrame(() => {
      const max = document.documentElement.scrollHeight - window.innerHeight
      const pct = max > 0 ? Math.min(100, Math.max(0, (window.scrollY / max) * 100)) : 0
      if (bar) bar.style.width = pct.toFixed(1) + '%'
      if (stage && window.scrollY < 700) {
        stage.style.transform = `translate3d(0, ${(window.scrollY * 0.08).toFixed(1)}px, 0)`
      }
      ticking = false
    })
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  onScroll()
}

function initLiveTimer() {
  const el = document.getElementById('liveTimer')
  if (!el) return
  let seconds = 2 * 3600 + 34 * 60 + 59
  setInterval(() => {
    if (document.hidden || seconds <= 0) return
    seconds--
    const h = Math.floor(seconds / 3600)
    const m = Math.floor(seconds / 60) % 60
    const s = seconds % 60
    el.textContent = [h, m, s].map((v) => String(v).padStart(2, '0')).join(':')
  }, 1000)
}

try {
  applyTheme(localStorage.getItem('ant.theme') || 'dark')
} catch {
  applyTheme('dark')
}
initHeatGrid()
applyLang(lang)
initScrollEffects()
initLiveTimer()

document.getElementById('langSelect')?.addEventListener('change', (e) => {
  const val = (e.target as HTMLSelectElement).value
  if (val === 'RU' || val === 'EN' || val === 'KZ') applyLang(val)
})
document.getElementById('themeToggle')?.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light')
})
for (const btn of document.querySelectorAll<HTMLButtonElement>('.modeTabs button')) {
  btn.addEventListener('click', () => {
    const key = btn.dataset.mode
    if (key === 'solo' || key === 'friend' || key === 'party') renderMode(key)
  })
}
window.addEventListener('resize', updateModeRail)
