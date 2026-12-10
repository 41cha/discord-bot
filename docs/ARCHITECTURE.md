# 🏗️ Технічна архітектура — KNESS Meeting Assistant

Цей документ описує внутрішній пристрій бота, аудіопайплайн із мульти-спікерною атрибуцією, контракт із Google Gemini API (Structured Outputs), схему збереження стану та обробку граничних випадків (edge-cases).

---

## 1. Наскрізний потік даних (End-to-End Pipeline)

```mermaid
sequenceDiagram
    autonumber
    actor User as Учасники Voice
    participant Cmd as Slash Commands
    participant VM as VoiceManager & AudioRecorder
    participant FS as Temp Storage (WAV + Manifest)
    participant AI as Gemini 2.5 Flash
    participant Store as SessionStore (JSON/SQLite)
    participant Discord as Channel Embed & User DMs

    User->>Cmd: /record
    Cmd->>VM: startRecording(guildId, voiceChannel)
    Cmd-->>Discord: Status: "🔴 Йде запис..."
    loop Коли хтось говорить
        User->>VM: Opus audio packets
        VM->>VM: receiver.speaking.on('start', userId)
        VM->>FS: Decode Opus -> PCM -> utterance_seq_userId.wav
    end
    User->>Cmd: /stop
    Cmd-->>Discord: Status: "⚙️ Аналізую розмову через Gemini..."
    VM->>FS: Збірка аудіо + Speaker Timeline Manifest
    FS->>AI: Multimodal Request (Audio + Manifest + responseSchema)
    AI-->>Cmd: Strict JSON (summary, decisions, action_items)
    Cmd->>Store: Save MeetingRecord & ActionItems
    Cmd->>Discord: Publish KNESS Summary Embed
    Cmd->>Discord: Send Personal DMs (+ Buttons) / Fallback in channel
    Cmd-->>Discord: Status: "✅ Готово!"
    FS->>FS: Cleanup temp WAV/PCM files (finally)
```

---

## 2. Вирішення проблеми мульти-спікерності (Speaker Attribution)

Головна складність голосових ботів — зрозуміти, **хто саме сказав кожну фразу**, щоб AI-модель призначила задачу правильному `userId`, а не переплутала голоси.

### Чому не можна просто записати один змішаний потік?
Якщо змішати голоси в один аудіофайл без метаданих, LLM не знатиме Discord ID спікерів (особливо якщо учасники не називають себе по імені).

### Архітектурне рішення: Per-Speaker Utterance Capture + Timeline Manifest

Discord надає окремий Opus-потік на кожного користувача через `connection.receiver`. Наш `AudioRecorder` використовує це так:

1. **Фіксація старту зустрічі (`meetingStartTime = Date.now()`):**
   Усередині `MeetingSession` формується список зареєстрованих учасників каналу:
   ```ts
   interface ParticipantMeta {
     userId: string;
     username: string;
     displayName: string; // server nickname або globalName
   }
   ```
2. **Запис окремих реплік (`Utterance`):**
   - На подію `receiver.speaking.on('start', (userId) => ...)` створюється підписка `receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: 1000 } })`.
   - Потік декодується через `prism-media` (`48000 Hz`, `2 channels`, `frameSize: 960`) у сирий PCM (`s16le`).
   - Фіксується `startOffsetMs = Date.now() - meetingStartTime` і при закритті потоку — `endOffsetMs`.
   - Якщо тривалість репліки `< 500 ms` (або розмір PCM `< 48000 * 2 * 2 * 0.5` байт = 96 KB) — репліка відкидається як шум/клік.
   - Інакше до PCM додається 44-байтний RIFF WAV заголовок (або потік конвертується у моно 16kHz WAV через `ffmpeg` для зменшення розміру у ~6 разів!).
3. **Стратегія передачі аудіо в Gemini 2.5 Flash:**
   Є два режими залежно від тривалості зустрічі:
   - **Режим A — Chronological Concatenated Audio + Speaker Timeline Manifest (Рекомендований для хакатону):**
     - Репліки сортуються за `startOffsetMs`.
     - За допомогою `ffmpeg` (або простої конкатенації нормалізованих PCM/WAV з короткою паузою 300ms між репліками) формується один компактний аудіофайл `meeting_<id>.wav` (16kHz, mono, 16-bit PCM ≈ 1.9 МБ/хв; у MP3/OGG ≈ 0.3 МБ/хв).
     - Паралельно будується **Speaker Timeline Manifest** — точний часовий індекс у форматі тексту, який передається разом з аудіо у prompt:
       ```text
       УЧАСНИКИ ЗУСТРІЧІ (Використовуй ЛИШЕ ці userId для assignee_id):
       - userId: "849201948201948201" | Ім'я: "Олена Коваленко" (@olena_k)
       - userId: "739102938475619283" | Ім'я: "Максим Іваненко" (@max_dev)

       ХРОНОЛОГІЯ РЕПЛІК (Таймкоди в об'єднаному аудіофайлі):
       [00:00.0 - 00:08.4] Говорить: Олена Коваленко (userId: "849201948201948201")
       [00:08.7 - 00:21.2] Говорить: Максим Іваненко (userId: "739102938475619283")
       [00:21.5 - 00:29.0] Говорить: Олена Коваленко (userId: "849201948201948201")
       ```
     - **Чому це ідеально:** Gemini 2.5 Flash чує реальну інтонацію, термінологію та мову (UK/EN) в аудіофайлі, а точний маніфест на 100% усуває плутанину, кому належить голос на кожному відрізку!

   - **Режим B — Per-Speaker Batching (резервний для паралельних суперечок):**
     Якщо двоє спікерів говорять одночасно, в об'єднаному аудіо вони не накладаються один на одного, бо репліки поставлені послідовно за `startOffsetMs` у чергу. Таким чином зберігається розбірливість обох реплік.

---

## 3. Схема стану та персистенції (Data Model)

Для хакатону достатньо комбінації оперативної пам'яті (`Map<guildId, ActiveSession>` для активного запису) та локального файлового сховища (`data/meetings.json` або `better-sqlite3`), щоб команди `/summary`, `/tasks` та інтерактивні кнопки в DM працювали навіть після перезапуску бота.

### TypeScript-інтерфейси (`src/types/meeting.ts`)

```ts
export type TaskPriority = 'high' | 'medium' | 'low';
export type TaskStatus = 'pending' | 'done' | 'rescheduled' | 'needs_clarification';

export interface ParticipantMeta {
  userId: string;
  username: string;
  displayName: string;
}

export interface UtteranceSegment {
  id: string;
  userId: string;
  displayName: string;
  rawPcmPath: string;
  startOffsetMs: number;
  endOffsetMs: number;
  durationMs: number;
}

export interface ActionItem {
  taskId: string;            // Унікальний короткий ID, напр. "t1", "t2" (для customId кнопок)
  assignee_id: string | null; // Discord userId або null, якщо відповідального не визначено
  assignee_name: string;     // Відображуване ім'я
  task: string;              // Чітке формулювання задачі
  deadline: string;          // Формат YYYY-MM-DD або "Не вказано"
  priority: TaskPriority;
  status: TaskStatus;        // Стан у системі бота (за замовчуванням 'pending')
  dmSent: boolean;           // Чи вдалося доставити в DM
}

export interface FollowUpResult {
  meeting_title: string;
  language: 'uk' | 'en' | 'mixed';
  summary: string;
  decisions: string[];
  action_items: Omit<ActionItem, 'taskId' | 'status' | 'dmSent'>[];
  open_questions: string[];
}

export interface StoredMeeting {
  meetingId: string;         // Напр. "mtg_20261211_0034"
  guildId: string;
  textChannelId: string;
  voiceChannelId: string;
  startedByUserId: string;
  startedAt: string;         // ISO 8601
  endedAt: string;           // ISO 8601
  durationSeconds: number;
  participants: ParticipantMeta[];
  summary: string;
  meetingTitle: string;
  decisions: string[];
  openQuestions: string[];
  actionItems: ActionItem[];
}
```

---

## 4. Схема JSON-відповіді Gemini API (Structured Output)

Використовуємо механізм `generationConfig.responseMimeType = "application/json"` та `generationConfig.responseSchema` у `@google/generative-ai`, що гарантує синтаксично валідний JSON без markdown-обгорток.

### Визначення `responseSchema` (`src/services/ai/responseSchema.ts`)

```ts
import { SchemaType, type ResponseSchema } from '@google/generative-ai';

export const meetingFollowUpSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    meeting_title: {
      type: SchemaType.STRING,
      description: 'Коротка змістовна назва зустрічі (3-7 слів) мовою зустрічі.',
    },
    language: {
      type: SchemaType.STRING,
      format: 'enum',
      enum: ['uk', 'en', 'mixed'],
      description: 'Основна мова розмови.',
    },
    summary: {
      type: SchemaType.STRING,
      description: 'Структурований підсумок зустрічі (3-6 речень або 3-5 булітів) із головним контекстом і результатом.',
    },
    decisions: {
      type: SchemaType.ARRAY,
      items: { type: SchemaType.STRING },
      description: 'Список конкретних прийнятих рішень. Якщо рішень не було — порожній масив [].',
    },
    action_items: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          assignee_id: {
            type: SchemaType.STRING,
            nullable: true,
            description: 'Точний Discord userId відповідального зі списку учасників. Якщо виконавець невідомий — null.',
          },
          assignee_name: {
            type: SchemaType.STRING,
            description: 'Ім’я відповідального (або "Команда / Не призначено", якщо assignee_id === null).',
          },
          task: {
            type: SchemaType.STRING,
            description: 'Конкретна дія, яку потрібно виконати (дієслово + очікуваний результат).',
          },
          deadline: {
            type: SchemaType.STRING,
            description: 'Дедлайн у форматі YYYY-MM-DD (розрахований від дати зустрічі) або "Не вказано".',
          },
          priority: {
            type: SchemaType.STRING,
            format: 'enum',
            enum: ['high', 'medium', 'low'],
            description: 'Пріоритет задачі на основі терміновості та важливості в розмові.',
          },
        },
        required: ['assignee_id', 'assignee_name', 'task', 'deadline', 'priority'],
      },
    },
    open_questions: {
      type: SchemaType.ARRAY,
      items: { type: SchemaType.STRING },
      description: 'Питання, що залишились невирішеними або потребують додаткового обговорення.',
    },
  },
  required: ['meeting_title', 'language', 'summary', 'decisions', 'action_items', 'open_questions'],
};
```

Додатково після отримання відповіді від Gemini вона проходить валідацію через **Zod** + перевірку `assignee_id`: якщо LLM повернула ID, якого немає у списку учасників зустрічі, він безпечно скидається в `null`, щоб не викликати помилку при відправці DM.

---

## 5. Обробка Edge-Cases

| Сценарій | Проблема | Рішення в архітектурі |
| :--- | :--- | :--- |
| **Закриті DM у користувача** | `user.send(...)` кидає `DiscordAPIError[50007]: Cannot send messages to this user` | `dmDispatcher.ts` ловить код `50007`, логує статус `dmSent: false` і після завершення розсилки публікує в текстовому каналі зустрічі акуратний fallback-блок зі згадкою `<@userId>` та його задачами (або пропозицією відкрити DM і викликати `/tasks`). |
| **Порожній запис / повна тиша** | Користувачі мовчали або говорили менше 1.5 сек — Gemini може почати галюцинувати | Перед викликом AI перевіряємо `utterances.length > 0` та загальну тривалість мовлення `>= 1500 ms`. Якщо тиша — повертаємо в канал інформаційний Embed *"Не зафіксовано достатньо мовлення для аналізу"* без витрати квоти API. |
| **Занадто довга зустріч (> 30–60 хв)** | Великий розмір WAV у RAM; ліміт `inlineData` (20 МБ) | 1) Пишемо репліки стрімом на диск (не тримаємо PCM у RAM).<br>2) Конвертуємо аудіо у стиснутий OGG/MP3 (16kHz mono ≈ 18 МБ/год) або розбиваємо на чанки по 20 хв.<br>3) Використовуємо **Google File API** (`GoogleAIFileManager`) замість `inlineData` і видаляємо файл з Google після відповіді.<br>4) Жорсткий запобіжник `MAX_MEETING_MINUTES` (за замовчуванням 60 хв) з автоматичною зупинкою і попередженням у канал. |
| **Розрив VoiceConnection / Кік бота** | Бот раптово втратив зв'язок під час `/record` | Обробник `VoiceConnectionStatus.Disconnected` намагається перепідключитись за 5с; якщо ні — закриває активні потоки запису, зберігає накопичені репліки та інформує в текстовий канал, що частковий запис доступний для аналізу. |
| **Усі вийшли з голосового каналу** | Бот залишився сам і записує тишу | Подія `voiceStateUpdate`: якщо в каналі залишився лише бот — чекаємо 30 секунд; якщо ніхто не повернувся і йде запис, автоматично запускаємо фіналізацію `/stop`, щоб не втратити дані зустрічі. |
| **Rate Limit / Таймаут Gemini (429 / 503)** | Безкоштовний ключ AI Studio має обмеження RPM/TPM | Обгортка `withRetry` (3 спроби з exponential backoff 2s→4s→8s) + `AbortController` таймаут. Якщо всі спроби впали — статус-повідомлення оновлюється на дружню помилку з порадою спробувати пізніше. |
| **Перевищення лімітів Discord Embed** | Summary > 4096 або поле задач > 1024 символів | `discordFormatter.ts` розбиває довгі списки на кілька полів (≤ 1000 знаків) та при перевищенні 5500 знаків розкладає на кілька Embed-ів. |

---

## 6. Альтернативна реалізація на Python (`py-cord`)

Якщо команда вирішить використовувати Python замість Node.js/TypeScript:
- **Voice Capture:** бібліотека `py-cord` (`pip install py-cord[voice]`) має вбудований метод `vc.start_recording(discord.sinks.WaveSink(), finished_callback, channel)`.
- **Особливість `py-cord`:** `WaveSink` автоматично зберігає окремий `audio_data` (`BytesIO`) для кожного `user_id` (`sink.audio_data.items()`), що спрощує розділення спікерів, але не дає точного міжспікерного таймлайну реплік без власного кастомного `Sink`.
- **AI SDK:** використовуйте `google-genai` (`client.models.generate_content(model="gemini-2.5-flash", contents=[uploaded_file, prompt], config=GenerateContentConfig(response_mime_type="application/json", response_schema=...))`).
- Уся логіка промптів (`docs/PROMPTS.md`) та UI (`docs/DESIGN_UI.md`) переноситься 1-в-1.
