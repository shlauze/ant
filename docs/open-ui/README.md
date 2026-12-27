# Open UI в ANT
Источник: https://github.com/21ar/open-ui (AI.md и guides/index.json).
Это архив дизайн-референсов, а не npm-пакет. В ANT используется локальный индекс
путей (753 имени приложений, 2978 кодов) и собственный React/CSS, без заимствования
чужих ассетов или сторонней runtime-зависимости. Полный видеокаталог не скачан.

## Запуск
- `npm run design:refs -- Amie` — поиск гида приложения.
- `npm run design:refs -- streak` — поиск выбранных ANT референсов по тегу.
- `npm run design:refs -- 1551272824` — поиск по коду.
- `npm run design:lab` — Vite, открыть http://localhost:5173/design-lab/ (демо-данные).
- `npm run test:open-ui` — браузерные тесты лаборатории (Chrome через Playwright).
- `npm run build` — сборка ANT; лаборатория не входит в production entrypoints.

## Реальные компоненты
| Референс | Файл | Как менять |
|---|---|---|
| [1551272824](https://github.com/21ar/open-ui/blob/main/guides/references/1551272824/DESIGN.md) | src/pledge.tsx → PresetPicker | Менять gap, radius, min-height и скорость antCheckIn в open-ui-patterns.css. Суммы и проверку не трогать. |
| [1961521810](https://github.com/21ar/open-ui/blob/main/guides/references/1961521810/DESIGN.md) | src/streaks.tsx → StreakProgress | Менять высоту .antProgressTrack и длительность transition; показатель из данных сервера. |
| [1867704791](https://github.com/21ar/open-ui/blob/main/guides/references/1867704791/DESIGN.md) | src/streaks.tsx → MilestoneVisual | Менять размер медали, длительность antMedalIn/antMilestoneIn; кнопка подтверждения остаётся доступной немедленно. |

Компоненты используют существующие токены --green, --dim, --card, --line, --title
из src/style.css. В светлой теме применяются те же селекторы с другими значениями.
CSS учитывает prefers-reduced-motion. Видеозаписи доступны по ссылкам исходных гайдов;
описания, таблицы наблюдений и постеры изучены, видео не скачаны.

## Интеграция с интерфейсом ANT

В редакторе готовая сумма обновляет числовое поле, а вложенное окно выбора возвращает фокус после закрытия. Индикаторы пати и серии показывают прогресс по существующим данным. На недельном графике выбор дня раскрывает дату и число подтверждённых результатов. Веха серии объединяет фирменного муравья и металлический кубок из ANT Icon Set. Кнопка продолжения доступна сразу, а reduced motion отключает анимацию.

| Design Lab, тёмная тема | Design Lab, светлая тема |
| --- | --- |
| ![Design Lab на широком экране](screenshots/lab-desktop.png) | ![Design Lab на телефоне](screenshots/lab-mobile.png) |

[Недельный график, 320 px](screenshots/weekly-chart.png) · [Прогресс пати](screenshots/party.png) · [Веха серии](screenshots/milestone.png) · [Выбор суммы в редакторе](screenshots/pledge.png)

Сборка, лаборатория и сценарий «Цена слова» проверены. Снимки получены на тестовых данных. Из 92 общих тестов прошли 88. Те же четыре сбоя в сценариях приглашений в пати и челленджей воспроизводятся на чистой `main`.

## Как подобрать следующий референс
Прочитай https://github.com/21ar/open-ui/blob/main/AI.md. Найди два примера по
похожему взаимодействию через `npm run design:refs -- <название/код>` и
https://github.com/21ar/open-ui/blob/main/browse/tags.md. Прочитай DESIGN.md,
проверь триггер, опорный элемент, промежуточное и конечное состояния.
Реализуй собственный вариант ANT с существующими токенами. Не меняй API и бизнес-логику.
Проверь узкий/широкий экраны, клавиатуру, касание, reduced motion;
укажи использованные коды, изменённые файлы и результаты проверки.
