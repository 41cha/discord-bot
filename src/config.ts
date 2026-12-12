import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const requiredEnvString = (name: string): z.ZodString =>
  z
    .string({
      required_error: `Змінна ${name} відсутня у .env`,
      invalid_type_error: `Змінна ${name} повинна бути рядком`,
    })
    .trim()
    .min(1, `Змінна ${name} не може бути порожньою`);

const envSchema = z.object({
  DISCORD_TOKEN: requiredEnvString('DISCORD_TOKEN'),
  CLIENT_ID: requiredEnvString('CLIENT_ID'),
  GUILD_ID: requiredEnvString('GUILD_ID'),
  GEMINI_API_KEY: requiredEnvString('GEMINI_API_KEY'),
  TRELLO_KEY: requiredEnvString('TRELLO_KEY'),
  TRELLO_TOKEN: requiredEnvString('TRELLO_TOKEN'),
  TRELLO_LIST_ID: requiredEnvString('TRELLO_LIST_ID'),

  GEMINI_MODEL: z.string().trim().min(1).default('gemini-3.5-flash-lite'),
  RECORDINGS_DIR: z.string().trim().min(1).default('./recordings'),
  DATA_DIR: z.string().trim().min(1).default('./data'),
  MAX_MEETING_MINUTES: z.coerce.number().int().positive().default(60),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  DEFAULT_LANGUAGE: z.enum(['auto', 'uk', 'en']).default('uk'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  NOTIFY_CHANNEL_ID: z.string().trim().optional().default(''),
  TRELLO_DONE_LIST_ID: z.string().trim().optional().default(''),
});

export type AppConfig = z.infer<typeof envSchema>;

function loadConfig(): AppConfig {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => {
        const key = issue.path.join('.') || 'ENV';
        return `  - ${key}: ${issue.message}`;
      })
      .join('\n');

    console.error(
      `[config] Помилка конфігурації середовища (.env). Перевірте обов'язкові змінні:\n${details}`,
    );
    process.exit(1);
  }

  return parsed.data;
}

export const config: AppConfig = loadConfig();
