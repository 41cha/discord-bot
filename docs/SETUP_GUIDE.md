# 🛠️ Швидка шпаргалка для команди — Налаштування та запуск бота

Цей гайд написаний максимально просто — крок за кроком, без зайвої теорії. Навіть якщо ви вперше робите Discord-бота або працюєте з Gemini API, за цим чеклистом ви запустите проєкт за 10–15 хвилин.

---

## 1. Де взяти безкоштовний API-ключ Gemini

Google дає безкоштовний доступ до моделі **`gemini-2.5-flash`** через Google AI Studio — банківська картка не потрібна.

### Кроки отримання ключа:
1. Перейдіть на сайт [Google AI Studio (API Keys)](https://aistudio.google.com/apikey) та увійдіть через свій Google-акаунт.
2. Натисніть кнопку **Create API key** (синя кнопка зверху або по центру).
3. Якщо у вас ще немає Google Cloud проєкту — виберіть **Create API key in new project**. Через пару секунд з'явиться ключ.
4. Натисніть **Copy** і збережіть ключ у надійному місці.

### ⚠️ Важливо про безкоштовний тариф (Free Tier):
- Для моделі `gemini-2.5-flash` діють ліміти на кількість запитів на хвилину (**RPM** — орієнтовно ~10–15 запитів/хв) та на день (**RPD** — кілька сотень запитів/день, залежно від актуальних правил Google AI Studio).
- **Не спамте кнопкою `/stop` по 10 разів за хвилину** під час тестів: якщо перевищите ліміт, API поверне помилку `429 Too Many Requests` і доведеться зачекати хвилину.
- Для тестів достатньо записувати короткі фрази по 5–15 секунд.

### Куди вставити ключ:
1. У корені проєкту зробіть копію файлу `.env.example` і назвіть її просто **`.env`**.
2. Знайдіть рядок `GEMINI_API_KEY=...` і вставте свій ключ без лапок і пробілів:
   ```env
   GEMINI_API_KEY=AIzaSyТвійРеальнийКлючТут
   ```
3. **Залізне правило безпеки:** НІКОЛИ не скидайте файл `.env` або сам ключ у спільний чат Telegram/Discord і не комітьте його на GitHub (файл `.env` уже додано в `.gitignore`, але завжди перевіряйте!).

---

## 2. Як створити та налаштувати Discord-бота (з нуля до додавання на сервер)

### Крок 1. Створення додатку, отримання `CLIENT_ID` і `DISCORD_TOKEN`
1. Відкрийте [Discord Developer Portal](https://discord.com/developers/applications) і залогіньтеся своїм Discord-акаунтом.
2. Натисніть **New Application** (праворуч зверху), введіть назву (наприклад, `KNESS Meeting Bot`), погодьтеся з правилами і натисніть **Create**.
3. На першій сторінці **General Information** знайдіть **Application ID** → натисніть **Copy**. Це ваш **`CLIENT_ID`** для файлу `.env`.
4. У лівому меню перейдіть у вкладку **Bot**.
5. Знайдіть секцію **Token** → натисніть **Reset Token** → підтвердьте → скопіюйте отриманий токен. Це ваш **`DISCORD_TOKEN`** для файлу `.env`.
   > 💡 Токен показується **лише один раз**! Якщо загубили — просто знову натисніть **Reset Token** і оновіть `.env`.

### Крок 2. Обов'язкові галочки в Privileged Gateway Intents
На тій самій вкладці **Bot** прокрутіть сторінку трохи вниз до блоку **Privileged Gateway Intents** і увімкніть ці два перемикачі:
- ✅ **Server Members Intent** — без нього бот не бачитиме список учасників сервера, їхні нікнейми та не зможе коректно розсилати задачі в особисті повідомлення (DM).
- ✅ **Message Content Intent** — потрібен для читання текстового контексту та коректної обробки повідомлень у каналах.

Обов'язково натисніть **Save Changes** внизу екрана!

### Крок 3. Запрошення бота на тестовий сервер (OAuth2 -> URL Generator)
1. У лівому меню відкрийте **OAuth2** → **URL Generator**.
2. У блоці **Scopes** поставте галочки на:
   - ✅ `bot`
   - ✅ `applications.commands` *(без цього Slash-команди `/join`, `/record` не з'являться!)*
3. Нижче з'явиться блок **Bot Permissions**. Оберіть мінімально необхідні права:
   - ✅ `View Channels` (бачити канали)
   - ✅ `Send Messages` (писати в текстові канали)
   - ✅ `Embed Links` (відправляти красиві картки-звіти)
   - ✅ `Read Message History` (читати історію каналу)
   - ✅ `Connect` (заходити у голосовий канал)
   - ✅ `Speak` (потрібно для активного голосового з'єднання в Discord)
4. Прокрутіть у самий низ, скопіюйте **Generated URL**, вставте його в нову вкладку браузера, виберіть свій тестовий сервер і натисніть **Authorize**.

### Бонус: де взяти `GUILD_ID` для `.env`?
1. У клієнті Discord відкрийте **Налаштування користувача (шестерня)** → **Розширені** → увімкніть **Режим розробника (Developer Mode)**.
2. Клацніть правою кнопкою миші по іконці вашого тестового сервера зліва → **Копіювати ID сервера**.
3. Вставте це число в `.env` у рядок `GUILD_ID=...`. *(Це потрібно, щоб Slash-команди з'являлися на сервері миттєво, а не через 1 годину).*

---

## 3. Як підключити бота до голосового каналу та записати звук

Для роботи з голосом у Node.js використовуються такі пакети:
- `@discordjs/voice` — підключає бота до голосового каналу та приймає аудіопотоки учасників.
- `prism-media` — розпаковує стиснутий звук Discord (формат **Opus**) у сирий звук (**PCM**).
- `opusscript` *(або `@discordjs/opus`)* — кодек, який безпосередньо декодує Opus-пакети (`opusscript` працює на Windows одразу без встановлення Visual Studio C++).
- `libsodium-wrappers` — бібліотека шифрування голосового трафіку Discord (обов'язкова для `@discordjs/voice`).
- `ffmpeg-static` — готовий бінарник FFmpeg, щоб зручно збирати та стискати записані файли.

### Як це працює «на пальцях»:
1. Користувач пише `/record` у текстовому каналі. Бот дивиться, в якому голосовому каналі зараз сидить ця людина (`member.voice.channel`).
2. Бот підключається в той самий голосовий канал функцією `joinVoiceChannel(...)` і отримує об'єкт з'єднання `connection`.
3. Бот підписується на подію `connection.receiver.speaking.on('start', (userId) => ...)`. Щойно хтось у каналі вмикає голос і починає говорити, Discord передає боту його `userId`.
4. Для цього `userId` бот відкриває окремий потік `receiver.subscribe(userId)`, пропускає його через декодер `prism-media` і записує на диск у файл із `userId` у назві (наприклад, `1730000_8492019482.pcm`). Так ми точно знаємо, **хто саме і коли** сказав кожну фразу!

### Готовий приклад коду на TypeScript (для розуміння та захисту проєкту)

```ts
import fs from 'node:fs';
import path from 'node:path';
import { GuildMember, type ChatInputCommandInteraction } from 'discord.js';
import {
  EndBehaviorType,
  VoiceConnectionStatus,
  entersState,
  joinVoiceChannel,
} from '@discordjs/voice';
import prism from 'prism-media';

// Функція-приклад, яка підключається до голосу і записує кожного спікера в окремий файл
export async function joinAndRecordExample(
  interaction: ChatInputCommandInteraction,
  recordingsDir: string
): Promise<void> {
  // 1. Дістаємо учасника, який викликав команду, та перевіряємо його голосовий канал
  const member = interaction.member;
  if (!(member instanceof GuildMember) || !member.voice.channel) {
    await interaction.reply({ content: 'Спочатку зайдіть у голосовий канал!', ephemeral: true });
    return;
  }

  const voiceChannel = member.voice.channel;

  // 2. Підключаємо бота до голосового каналу користувача
  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: voiceChannel.guild.id,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
    selfDeaf: false, // ВАЖЛИВО: false, щоб бот міг чути інших (інакше Discord не надішле звук!)
    selfMute: true,  // Бот сам не говорить, тільки слухає
  });

  // Чекаємо, поки голосове з'єднання стане активним (максимум 15 секунд)
  await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
  await interaction.reply(`🎙️ Підключився до **${voiceChannel.name}** і почав запис!`);

  // Створюємо папку для тимчасових записів, якщо її ще немає
  fs.mkdirSync(recordingsDir, { recursive: true });

  // 3. Слухаємо момент, коли хтось із учасників починає говорити
  const receiver = connection.receiver;

  receiver.speaking.on('start', (userId: string) => {
    // Ігноруємо ботів і не створюємо другий потік, якщо вже пишемо цього спікера
    const speaker = voiceChannel.members.get(userId);
    if (speaker?.user.bot || receiver.subscriptions.has(userId)) {
      return;
    }

    // Підписуємось на Opus-потік конкретного користувача (запис закінчиться через 1 сек тиші)
    const opusStream = receiver.subscribe(userId, {
      end: {
        behavior: EndBehaviorType.AfterSilence,
        duration: 1000,
      },
    });

    // Створюємо декодер зі стандартними параметрами звуку Discord (48 kHz, стерео)
    const pcmDecoder = new prism.opus.Decoder({
      rate: 48000,
      channels: 2,
      frameSize: 960,
    });

    // Формуємо ім'я файлу з часовою міткою та ID спікера (щоб прив'язати голос до людини)
    const fileName = `${Date.now()}_${userId}.pcm`;
    const filePath = path.join(recordingsDir, fileName);
    const writeStream = fs.createWriteStream(filePath);

    // Обов'язково обробляємо помилки потоків, щоб битий UDP-пакет не поклав бота
    opusStream.on('error', (err) => console.error(`Помилка opusStream (${userId}):`, err.message));
    pcmDecoder.on('error', (err) => console.error(`Помилка декодера (${userId}):`, err.message));

    // З'єднуємо конвеєр: Discord Opus -> Декодер PCM -> Запис у файл на диск
    opusStream.pipe(pcmDecoder).pipe(writeStream);
  });
}
```

> **Чому це круто пояснити журі:** завдяки `selfDeaf: false` та `receiver.speaking.on('start', userId)` ми записуємо не суцільну «кашу», а ізольовані репліки кожного спікера з точним `userId` і часом початку. Потім Gemini отримує аудіо + список, хто коли говорив, і ніколи не плутає, кому призначити задачу!

---

## 4. Швидкий запуск проєкту локально

### Крок за кроком:
1. **Перевірте версію Node.js** (потрібна **20.x** або новіша):
   ```bash
   node -v
   ```
2. **Встановіть усі пакети** (виконувати в корені репозиторію):
   ```bash
   npm install
   ```
3. **Створіть і заповніть `.env`:**
   - Скопіюйте `.env.example` у `.env` (у Windows PowerShell: `Copy-Item .env.example .env`).
   - Впишіть туди `DISCORD_TOKEN`, `CLIENT_ID`, `GUILD_ID` та `GEMINI_API_KEY`.
4. **Зареєструйте Slash-команди на сервері** (робиться 1 раз або коли міняються назви команд):
   ```bash
   npm run deploy-commands
   ```
5. **Запустіть бота в режимі розробки:**
   ```bash
   npm run dev
   ```
   У консолі має з'явитися повідомлення, що бот успішно залогінився!

---

### ✅ Чеклист перевірки (і топ-3 часті проблеми новачків)

Якщо щось пішло не так, перевірте ці 3 пункти в першу чергу:

1. **Помилка `Used disallowed intents` при старті бота:**
   - **Причина:** Забули увімкнути галочки в Discord Developer Portal.
   - **Рішення:** Відкрийте вкладку **Bot** → прокрутіть до **Privileged Gateway Intents** → увімкніть `Server Members Intent` та `Message Content Intent` → натисніть **Save Changes**.

2. **Бот не реагує на `/join` або команди взагалі не з'являються в Discord:**
   - **Причина:** Забули запустити реєстрацію команд або не обрали scope `applications.commands` при запрошенні бота.
   - **Рішення:** Перевірте `CLIENT_ID` і `GUILD_ID` у `.env`, запустіть `npm run deploy-commands` та перезавантажте клієнт Discord (`Ctrl + R`).

3. **Бот заходить у голосовий канал, але файли запису порожні або падає з помилкою шифрування/Opus:**
   - **Причина A:** Не встановлений пакет шифрування (`libsodium-wrappers`) або декодер (`opusscript` / `@discordjs/opus`). Перевірте `npm install`.
   - **Причина B:** У `joinVoiceChannel` випадково стоїть `selfDeaf: true` (тоді Discord не надсилає боту звук інших учасників). Має бути **`selfDeaf: false`**.
   - **Причина C:** У ролі бота на сервері заборонені права `Connect` або `Speak` у конкретному приватному голосовому каналі.
