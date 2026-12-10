# 🧠 Бібліотека промптів — KNESS Meeting Assistant

Цей документ складається з двох частин:
- **Частина А:** Продакшн-промпти, які бот надсилає у **Google Gemini 2.5 Flash** під час роботи (Runtime).
- **Частина Б:** Послідовність із **5 готових промптів для AI-агента в IDE**, щоб зібрати робочий код хакатон-проєкту за 1–2 години без втрати якості.

---

## Частина А. Runtime System Prompts для Gemini API

### A1. Головний System Prompt (`MEETING_ANALYZER_SYSTEM_PROMPT`)

Використовуйте цей системний промпт при ініціалізації моделі `gemini-2.5-flash` разом із `responseMimeType: "application/json"` та `responseSchema` (див. `docs/ARCHITECTURE.md`).

```text
Ти — професійний AI-асистент із ведення технічних і бізнесових зустрічей для інноваційної енергетичної компанії KNESS.
Твоє завдання — проаналізувати наданий аудіозапис зустрічі у Discord та точну хронологію спікерів (Speaker Timeline Manifest), щоб сформувати структурований follow-up у форматі суворого JSON.

### ПРАВИЛА АНАЛІЗУ ТА МОВИ:
1. Мова виводу: генеруй текст (`meeting_title`, `summary`, `decisions`, `action_items[].task`, `open_questions`) тією мовою, якою велася основна частина зустрічі (українська або англійська). Якщо розмова двомовна з переважанням української — пиши українською, зберігаючи усталені англійські технічні терміни (API, PR, deploy, SCADA, backend тощо).
2. Жодних вигадок (Zero Hallucination):
   - Додавай у `decisions` і `action_items` ТІЛЬКИ те, про що реально домовились або що було озвучено в аудіо.
   - Якщо в аудіо лише тиша, нерозбірливий шум або немає жодної задачі — повертай порожні масиви `[]`, а не вигадуй приклади.
3. Конкретність формулювань:
   - Кожен пункт у `action_items[].task` формулюй як чітку дію (починай з дієслова в інфінітиві або наказовій формі: "Налаштувати...", "Підготувати...", "Перевірити..." / "Configure...", "Prepare...").
   - У `summary` дай 3–5 лаконічних речень: мета зустрічі, ключові обговорені теми та головний підсумок.

### ПРАВИЛА АТРИБУЦІЇ СПІКЕРІВ (`assignee_id`):
1. Тобі надано список учасників зустрічі (`PARTICIPANTS`) із їхніми точними Discord `userId` та іменами, а також хронологію реплік (`SPEAKER TIMELINE MANIFEST`) із таймкодами, хто говорить у кожен момент аудіозапису.
2. Визначай виконавця задачі, зіставляючи почуте в аудіо з відповідним таймкодом у маніфесті:
   - Якщо людина бере задачу на себе ("Я зроблю...", "Візьму це на себе", "I'll handle this") — став `assignee_id` того спікера, який це говорить на цьому таймкоді.
   - Якщо одному учаснику делегують задачу інші ("Максиме, зроби будь ласка...", "Передаємо це Олені") — став `assignee_id` відповідного адресата зі списку `PARTICIPANTS`.
3. СУВОРЕ ОБМЕЖЕННЯ: `assignee_id` може бути ЛИШЕ точним рядком `userId` зі списку `PARTICIPANTS` або `null` (якщо задача загальна для команди чи виконавець незрозумілий). НІКОЛИ не вигадуй нові ID.
4. Для `assignee_name` вказуй відображуване ім’я зі списку `PARTICIPANTS`, або `"Не призначено"`, якщо `assignee_id` є `null`.

### ПРАВИЛА ВИЗНАЧЕННЯ ДЕДЛАЙНІВ ТА ПРІОРИТЕТІВ:
1. Тобі передано поточну дату та день тижня зустрічі (`MEETING_DATE`).
2. Перетворюй відносні дати у формат `YYYY-MM-DD`:
   - "сьогодні" -> дата зустрічі;
   - "завтра" -> дата зустрічі + 1 день;
   - "до кінця тижня" / "до п'ятниці" -> дата найближчої п'ятниці;
   - "наступного понеділка" -> дата відповідного понеділка;
   - Якщо термін не названо взагалі -> `"Не вказано"` (або `"Not specified"`, якщо зустріч англійською).
3. Пріоритет (`priority`):
   - `"high"`: блокери, термінові баги, дедлайни протягом 1–2 днів, слова "терміново / критично / ASAP / пріоритет".
   - `"medium"`: стандартні задачі поточного спринту/тижня.
   - `"low"`: ідеї на майбутнє, рефакторинг, необов’язкові покращення без жорсткого строку.

### ФОРМАТ ВІДПОВІДІ:
Поверни ВИКЛЮЧНО валідний JSON об'єкт відповідно до заданої `responseSchema`. Не додавай жодних пояснень чи markdown-блоків поза JSON.
```

---

### A2. Шаблон User Prompt (динамічно формується в `meetingAnalyzer.ts`)

```text
Проаналізуй аудіозапис цієї командної зустрічі та поверни структурований JSON follow-up.

### МЕТАДАНІ ЗУСТРІЧІ:
- MEETING_DATE: {{ISO_DATE_AND_WEEKDAY}} (напр. 2026-12-11, Friday)
- VOICE_CHANNEL: {{VOICE_CHANNEL_NAME}}
- DURATION_SECONDS: {{DURATION_SECONDS}}
- DEFAULT_LANGUAGE_HINT: {{DEFAULT_LANGUAGE}}

### PARTICIPANTS (Використовуй ТІЛЬКИ ці userId для assignee_id):
{{PARTICIPANTS_LIST}}
// Приклад рядка: - userId: "849201948201948201" | displayName: "Олена Коваленко" | username: "olena_k"

### SPEAKER TIMELINE MANIFEST (Хто говорить на відповідних відрізках аудіофайлу):
{{SPEAKER_TIMELINE_MANIFEST}}
// Приклад рядка: [00:00.0 - 00:12.4] Олена Коваленко (userId: "849201948201948201")
```

> **Порада для тексту без аудіо (тестування або фолбек):** Якщо під час налагодження потрібно протестувати лише текстовий транскрипт без запису голосу, той самий System Prompt працює без змін — просто передайте `[00:00] Ім'я (userId): текст` замість аудіофайлу.

---

## Частина Б. Покрокові промпти для розробки коду в IDE

Виконуйте ці 5 промптів послідовно. Після кожного кроку перевіряйте компіляцію (`npx tsc --noEmit`).

---

### Крок 1: Ініціалізація проєкту, конфігурація та Slash-команди

```text
Дотримуючись інструкцій у `AGENTS.md` та структури з `docs/ARCHITECTURE.md`, виконай Крок 1 — створи фундамент Node.js + TypeScript проєкту:

1. Створи `package.json` з залежностями:
   - dependencies: `discord.js` (^14.16.0), `@discordjs/voice` (^0.17.0), `prism-media` (^1.3.5), `opusscript` (^0.0.8), `ffmpeg-static` (^5.2.0), `@google/generative-ai` (^0.21.0), `dotenv` (^16.4.5), `zod` (^3.23.8)
   - devDependencies: `typescript`, `tsx`, `@types/node`, `@types/opusscript` (якщо є або створи локальну декларацію типів у `src/types/`)
   - scripts: `dev` (`tsx watch src/index.ts`), `build` (`tsc`), `start` (`node dist/index.js`), `deploy-commands` (`tsx src/deploy-commands.ts`), `typecheck` (`tsc --noEmit`).
2. Створи `tsconfig.json` зі строгими налаштуваннями (`strict: true`, `moduleResolution: "NodeNext"`, `module: "NodeNext"`, `target: "ES2022"`, `outDir: "dist"`, `rootDir: "src"`).
3. Створи:
   - `src/config/env.ts`: завантаження `dotenv` та сувора Zod-валідація змінних з `.env.example` (`DISCORD_TOKEN`, `CLIENT_ID`, `GUILD_ID`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `RECORDINGS_DIR`, `DATA_DIR`, `MAX_MEETING_MINUTES`, `GEMINI_TIMEOUT_MS`, `DEFAULT_LANGUAGE`, `LOG_LEVEL`). При помилці — читабельний лог і `process.exit(1)`.
   - `src/utils/logger.ts`: простий структурований логер (`debug`, `info`, `warn`, `error`) з урахуванням `env.LOG_LEVEL`.
   - `src/types/meeting.ts`: усі інтерфейси з `docs/ARCHITECTURE.md` (`TaskPriority`, `TaskStatus`, `ParticipantMeta`, `UtteranceSegment`, `ActionItem`, `FollowUpResult`, `StoredMeeting`, `ActiveRecordingSession`).
4. Створи Slash-команди у `src/commands/` (`/join`, `/record`, `/stop`, `/summary`, `/tasks`) з їхніми `SlashCommandBuilder` визначеннями та базовими заглушками `execute(interaction)`, які поки що відповідають зрозумілим статусом, і реєстр `src/commands/index.ts`.
5. Створи `src/deploy-commands.ts` (реєстрація команд у гільдії якщо задано `GUILD_ID`, або глобально) та `src/index.ts` (ініціалізація Discord Client з `GatewayIntentBits.Guilds`, `GatewayIntentBits.GuildVoiceStates`, `GatewayIntentBits.GuildMembers`, `GatewayIntentBits.GuildMessages`, обробка `InteractionCreate` та graceful shutdown).

Після створення файлів запусти `npm install` і `npm run typecheck`, щоб переконатися, що все компілюється без помилок.
```

---

### Крок 2: Підключення до Voice Channel та пайплайн запису аудіо

```text
Дотримуючись `AGENTS.md` (секції 3.3 та 5) і `docs/ARCHITECTURE.md` (секція 2), реалізуй шар роботи з голосом та аудіо:

1. `src/services/storage/sessionStore.ts`:
   - Клас або модуль для керування активними сесіями запису (`Map<string, ActiveRecordingSession>` по `guildId`) та збереження завершених зустрічей (`StoredMeeting[]`) у JSON-файл `${env.DATA_DIR}/meetings.json` з безпечним створенням директорії.
   - Методи: `getActiveSession(guildId)`, `setActiveSession`, `deleteActiveSession`, `saveMeeting(meeting)`, `getLatestMeeting(guildId)`, `getMeetingById(meetingId)`, `getTasksByUser(guildId, userId)`, `updateTaskStatus(...)`, `updateTaskDeadline(...)`.
2. `src/services/audio/audioUtils.ts`:
   - Функція `writeWavHeader(pcmBufferLength, sampleRate = 48000, channels = 2, bitsPerSample = 16): Buffer` або додавання RIFF WAV заголовка до PCM-файлу.
   - Функція `mergeUtterancesToAudio(utterances: UtteranceSegment[], outputPath: string)` з використанням `ffmpeg-static` (через `child_process.spawn` або `execFile` без shell injection!), яка:
     * Конвертує та об'єднує відсортовані за `startOffsetMs` репліки у компактний моно `16kHz` WAV (або MP3/OGG) файл із короткою паузою 250ms між репліками.
     * Повертає `{ outputAudioPath, totalDurationMs, timelineManifest }` з точними таймкодами у новому об'єднаному файлі для кожного спікера!
   - Функція `cleanupMeetingFiles(paths: string[])` для гарантованого видалення тимчасових файлів.
3. `src/services/audio/voiceManager.ts`:
   - Підключення до голосового каналу (`joinVoiceChannel`), очікування `VoiceConnectionStatus.Ready` (таймаут 15с).
   - Надійна обробка `VoiceConnectionStatus.Disconnected` (спроба реконекту за 5с, інакше виклик callback фіналізації та `connection.destroy()`).
   - Auto-leave / auto-stop через `voiceStateUpdate`, якщо в голосовому каналі залишився лише бот на 30+ секунд.
4. `src/services/audio/audioRecorder.ts`:
   - Слухає `connection.receiver.speaking.on('start', userId => ...)`.
   - Ігнорує ботів і не дублює активну підписку (`receiver.subscriptions.has(userId)`).
   - Використовує `EndBehaviorType.AfterSilence` (`duration: 1000`) і `prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 })` з обробниками `.on('error')` на обох потоках.
   - Зберігає репліки на диск у `${env.RECORDINGS_DIR}/${meetingId}/`, фільтруючи фрагменти коротші за 500ms, і фіксує `ParticipantMeta` та `UtteranceSegment`.
   - Реалізує жорсткий ліміт `env.MAX_MEETING_MINUTES`.
5. Підключи `voiceManager` та `audioRecorder` у команди `/join` та `/record` (з live-статусом `🔴 Йде запис...` і Discord `<t:UNIX:R>` таймером).

Перевір типи командою `npm run typecheck`.
```

---

### Крок 3: Інтеграція Google Gemini 2.5 Flash із Structured Outputs

```text
Дотримуючись `AGENTS.md` (секція 3.4), `docs/ARCHITECTURE.md` (секції 4–5) та `docs/PROMPTS.md` (Частина А), реалізуй AI-сервіс аналізу зустрічей:

1. `src/services/ai/responseSchema.ts`:
   - Визнач `meetingFollowUpSchema` для `@google/generative-ai` (`SchemaType`) з полями `meeting_title`, `language`, `summary`, `decisions`, `action_items`, `open_questions`.
   - Створи відповідну Zod-схему `FollowUpResultZodSchema` для суворої runtime-валідації та санітизації JSON-відповіді.
2. `src/services/ai/geminiClient.ts`:
   - Ініціалізуй `GoogleGenerativeAI(env.GEMINI_API_KEY)` і `GoogleAIFileManager(env.GEMINI_API_KEY)` (з `@google/generative-ai/server`).
   - Реалізуй `withRetry(fn, { maxRetries: 3, baseDelayMs: 2000 })` для 429 / 503 / мережевих помилок та обгортку таймауту на базі `env.GEMINI_TIMEOUT_MS`.
3. `src/services/ai/meetingAnalyzer.ts`:
   - Встав системний промпт з `docs/PROMPTS.md` (Частина А1) та динамічний білдер user prompt (Частина А2).
   - Реалізуй `analyzeMeetingAudio(params: { audioPath, participants, timelineManifest, voiceChannelName, durationSeconds })`:
     * Якщо файл <= 15 МБ — може передавати як `inlineData` (base64) або через `GoogleAIFileManager.uploadFile` (що надійніше для WAV/MP3). Якщо завантажено через File API — обов'язково видаляй файл через `fileManager.deleteFile(uploadResult.file.name)` у блоці `finally`!
     * Очікуй JSON, парси через `FollowUpResultZodSchema`.
     * Валідуй, що кожен `assignee_id` належить `participants` (інакше встановлюй `null` та `assignee_name = "Не призначено"`).
     * Перетворюй у фінальний список `ActionItem[]` із короткими `taskId` (`t1`, `t2`, ...), `status: 'pending'`, `dmSent: false`.

Перевір компіляцію командою `npm run typecheck`.
```

---

### Крок 4: Форматування KNESS Embed, DM-розсилка та повний флоу `/stop`

```text
Дотримуючись `AGENTS.md` (секція 4) та `docs/DESIGN_UI.md`, реалізуй UI-форматер, DM-диспетчер та фіналізацію зустрічі:

1. `src/utils/discordFormatter.ts`:
   - Задай константи кольорів KNESS (`#00A8B5`, `#10B981`, `#EF4444`, `#3B82F6`, `#F59E0B`, `#0A2540`).
   - Реалізуй безпечні хелпери `truncate(str, max)` та `chunkLinesByLength(lines, maxLen = 1000)`.
   - Реалізуй:
     * `buildStatusEmbed(stage, details)` для етапів запису / підготовки / аналізу Gemini / завершення / помилки.
     * `buildMeetingSummaryEmbeds(meeting: StoredMeeting): EmbedBuilder[]` — будує красивий звіт із метаданими (дата, тривалість, кількість учасників), Summary, Decisions, Action Items (із бейджами пріоритету 🔴/🟡/🟢 та тегом `<@assignee_id>`), Open Questions. Гарантуй дотримання лімітів Discord: title <= 256, description <= 4096, field value <= 1024, fields <= 25, total <= 6000.
     * `buildDmTaskMessage(meeting, task: ActionItem)` — повертає `{ embeds, components }` з кнопками `✅ Виконано` (`task_done:<meetingId>:<taskId>`), `⏳ Перенести дедлайн` (`task_reschedule:<meetingId>:<taskId>`), `❓ Уточнити` (`task_clarify:<meetingId>:<taskId>`).
     * `buildDmFallbackEmbed(failedTasks)` — попередження у канал зі згадкою користувачів, у яких закриті DM (помилка 50007).
2. `src/services/notifications/dmDispatcher.ts`:
   - Групує задачі по `assignee_id` (ігнорує `null`).
   - Для кожної задачі пробує надіслати DM через `client.users.fetch(userId)` -> `user.send(...)`.
   - Ловить помилку `50007` (Cannot send messages to this user) окремо, позначаючи `dmSent = false` і збираючи задачі для fallback-повідомлення в канал.
3. Онови `src/commands/stop.ts`:
   - Викликає `deferReply()`.
   - Перевіряє, чи є активна сесія запису; зупиняє `audioRecorder`.
   - Перевіряє edge-case порожнього запису (`totalSpeechMs < 1500` -> дружнє повідомлення без виклику Gemini).
   - Послідовно оновлює статус-повідомлення: `🛑 Готую аудіо...` -> `⚙️ Аналізую розмову через Gemini...` -> `✅ Готово!`.
   - Зберігає `StoredMeeting` у `SessionStore`, публікує Summary Embed (і кнопку `📋 Мої задачі`), запускає `dmDispatcher` і за потреби публікує fallback Embed.
   - У блоці `finally` очищає тимчасові аудіофайли.

Перевір компіляцію командою `npm run typecheck`.
```

---

### Крок 5: Інтерактивні кнопки, Modal-вікна, команди `/summary`, `/tasks` та фінальний поліш

```text
Дотримуючись `docs/DESIGN_UI.md` (секція 4) та `docs/ARCHITECTURE.md`, реалізуй інтерактивність і команди перегляду:

1. `src/utils/buttonHandler.ts`:
   - Обробник `ButtonInteraction` для префіксів `task_done:`, `task_reschedule:`, `task_clarify:`, а також кнопки `my_tasks:<meetingId>`.
   - Обробник `ModalSubmitInteraction` для перенесення дедлайну (`modal_reschedule:<meetingId>:<taskId>`) та уточнення (`modal_clarify:<meetingId>:<taskId>`).
   - Для `task_done`: оновлює статус у `SessionStore`, редагує Embed у DM на зелений (`#10B981`) і вимикає кнопки.
   - Для `task_reschedule`: відкриває Modal з полем `YYYY-MM-DD`, валідує формат дати, оновлює `SessionStore` і DM Embed.
   - Для `task_clarify`: відкриває Modal з текстовим питанням і пересилає його в `meeting.textChannelId` з тегом організатора (`<@meeting.startedByUserId>`).
2. Підключи `buttonHandler` у `src/index.ts` на події `interaction.isButton()` та `interaction.isModalSubmit()`.
3. Заверши `src/commands/summary.ts`:
   - Опціональний параметр `meeting_id` (якщо не передано — бере останню зустріч гільдії з `SessionStore`).
   - Виводить красивий Embed через `buildMeetingSummaryEmbeds`.
4. Заверши `src/commands/tasks.ts`:
   - Опціональний параметр `scope` (`mine` за замовчуванням | `all`).
   - Показує активні та виконані задачі користувача (або всі задачі останньої зустрічі) з інтерактивними кнопками керування для своїх задач.
5. Проведи фінальну перевірку:
   - `npm run typecheck`
   - `npm run build`
   - Переконайся, що в коді немає захардкоджених секретів, `recordings/` не містить залишків, а всі помилки Voice/Gemini оброблені чисто.
```
