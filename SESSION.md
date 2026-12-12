# SESSION.md — Повна пам’ять проєкту та сесії

**Проєкт:** KNESS Meeting Assistant (Discord-бот для запису зустрічей, AI follow-up, транскриптів, задач у Trello та щоденного контролю дедлайнів)  
**Стек:** Node.js 20+, TypeScript (`"strict": true`), `discord.js` v14, `@discordjs/voice`, `prism-media` / `opusscript` / `libsodium-wrappers`, `@google/generative-ai` (`gemini-3.5-flash-lite`), `zod`, `vitest`.

---

## 1. Правила роботи
- Перед змінами читати наявний код і не ламати те, що вже працює.
- Жодних токенів, ключів або секретів у коді, логах чи git (`.env` та `team.json` у `.gitignore`).
- Валідація змінних середовища при старті через `zod` у `src/config.ts`.
- Після змін перевіряти `npm.cmd run typecheck`, `npm.cmd run build`, `npm.cmd test`.

---

## 2. Поточні slash-команди (`src/commands/index.ts`)
- `/ping` — перевірка затримки та працездатності бота.
- `/join` — підключення бота до голосового каналу.
- `/record` — старт запису зустрічі з публікацією статус-повідомлення в чат (захист від паралельних записів, автостоп по `MAX_MEETING_MINUTES` або коли всі вийшли з каналу).
- `/stop` — зупинка запису, формування Follow-up Embed, прикріплення `transcript-<meetingId>.txt` зі спікерами, чернетка задач із кнопками «Підтвердити» / «Скасувати» (10 хв, лише організатор), створення карток у Trello та персональні DM із посиланнями (з fallback у канал при помилці `50007`).
- `/mytasks` — перегляд відкритих карток поточного користувача зі списку `TRELLO_LIST_ID` (за `trelloMemberId` із `team.json`).
- `/trello-digest` — ручний запуск перевірки дедлайнів і станів задач на дошці Trello прямо зараз.
- `/config` *(лише для адміністраторів `Manage Server`)*:
  - `/config setup` — покроковий майстер у DM (ставить 10 питань по черзі й одразу зберігає кожну відповідь у `config` та `.env`; підтримує `пропустити`, `-`, `стоп`).
  - `/config view` — показує поточну конфігурацію з замаскованими ключами.
  - `/config ai` / `/config trello` / `/config server` — модальні вікна для швидкої зміни окремих блоків.

*(Тестову команду `/tasks-from-file` видалено за запитом).*

---

## 3. Ключові реалізовані механізми

### Голос, Gemini AI та мапінг виконавців
- **Аудіопайплайн (`src/services/audio/`):** окрема підписка на `receiver.speaking` по кожному `userId`, фільтрація фрагментів `< 0.5 с`, даунсемплінг у `16kHz mono WAV`, Speaker Timeline Manifest, обов’язкове видалення `.pcm`/`.wav` у блоці `finally` (`src/services/meetingPipeline.ts`).
- **Gemini (`src/services/ai/meetingAnalyzer.ts`, `src/agent/extractTasks.ts`):** модель за замовчуванням `gemini-3.5-flash-lite`, Structured Output + Zod-валідація, таймаут `GEMINI_TIMEOUT_MS`, retry при `429`/`503`, File API для файлів `> 15 МБ` із `deleteFile` у `finally`, санітизація `GEMINI_API_KEY` у помилках.
- **Промпт для виконавців:** призначає спікера при буквально першій особі («я зроблю»), зіставляє скорочені імена реальних учасників, але при згадці стороннього імені поза списком ставить `null` / `"не визначено"`.
- **Автопошук ID (`src/agent/team.ts`, `src/agent/runAgent.ts`, `src/trello/client.ts`):** якщо в `team.json` немає `discordId` або `trelloMemberId`, бот автоматично шукає учасників через `guild.members.fetch()` і `getListBoardId()` + `getBoardMembers()` з транслітерацією та нечутливим до регістру пошуком (`findBestNameMatch()`).

### Щоденний трекер дедлайнів Trello (`src/services/trello/trelloWatcher.ts`)
- `startDailyTrelloScheduler()` запускається при `ClientReady` і перевіряє дошку **щодня о 09:00** (також доступний вручну через `/trello-digest`).
- **За 1 день до дедлайну** (якщо задача досі в `TRELLO_LIST_ID` «Треба зробити» і не розпочата) — нагадування **лише користувачу в DM** із посиланням.
- **Якщо задача прострочена** — пінг **в DM людині + у загальний чат** (`NOTIFY_CHANNEL_ID` або останній канал зустрічі) зі згадкою `<@discordId>`.
- **Коли задача виконана** (перейшла у «Готово» / `TRELLO_DONE_LIST_ID` або `dueComplete: true`) — одноразове сповіщення в загальний чат (стан зберігається у `data/trello-watch.json`).

### Деплой на Render і надійність (`src/index.ts`, `src/services/audio/voiceManager.ts`)
- **Render Web Service (без БД / без MongoDB):** при наявності `PORT` піднімається HTTP healthcheck-сервер (`0.0.0.0:$PORT`, `200 OK`).
  - **Build Command:** `npm install && npm run build`
  - **Start Command:** `npm run start`
  - **Environment Variables:** обов’язкові змінні (`DISCORD_TOKEN`, `CLIENT_ID`, `GUILD_ID`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `TRELLO_KEY`, `TRELLO_TOKEN`, `TRELLO_LIST_ID`) + опційні (`NOTIFY_CHANNEL_ID`, `TRELLO_DONE_LIST_ID`).
  - *Примітка:* на Render зміни через `/config` діють одразу в пам’яті, але після рестарту контейнера відновлюються значення з Render Environment Variables.
- **Глобальний захист від падінь:**
  - `process.on('unhandledRejection')` та `process.on('uncaughtException')` у `src/index.ts`.
  - `client.on(Events.Error)`, `healthServer.on('error')`, безпечні `.catch(() => undefined)` при відповіді на прострочені інтеракції.
  - `connection.on('error')` і `connection.destroy()` при таймауті `Ready` у `src/services/audio/voiceManager.ts`.

---

## 4. Стан перевірок
- `npm.cmd run typecheck` (`tsc --noEmit`) — **пройдено (код 0)**.
- `npm.cmd run build` (`tsc`) — **пройдено (код 0)**.
- `npm.cmd test` (`vitest run`) — **6/6 файлів, 22/22 тести пройдено**:
  - `src/agent/team.test.ts` (6)
  - `src/config.test.ts` (4)
  - `src/services/notifications/dmDispatcher.test.ts` (2)
  - `src/commands/mytasks.test.ts` (2)
  - `src/services/trello/trelloWatcher.test.ts` (3)
  - `src/agent/runAgent.test.ts` (5)

---

## 5. Незакомічені локальні зміни (на момент збереження)
- `M src/commands/index.ts` — прибрано `tasksFromFileCommand`.
- `D src/commands/tasksFromFile.ts` — видалено тестову команду `/tasks-from-file`.
- `M src/index.ts` — глобальні обробники помилок (`unhandledRejection`, `uncaughtException`, `Events.Error`, `healthServer.on('error')`, безпечні reply/followUp).
- `M src/services/audio/voiceManager.ts` — обробник `connection.on('error')` і cleanup при таймауті `Ready`.
- `M SESSION.md` — оновлена пам’ять сесії.
