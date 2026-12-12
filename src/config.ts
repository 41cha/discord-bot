import fs from 'node:fs/promises';
import path from 'node:path';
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
  PORT: z.coerce.number().int().positive().optional(),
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

export type MutableConfigKey =
  | 'DISCORD_TOKEN'
  | 'CLIENT_ID'
  | 'GUILD_ID'
  | 'NOTIFY_CHANNEL_ID'
  | 'GEMINI_API_KEY'
  | 'GEMINI_MODEL'
  | 'TRELLO_KEY'
  | 'TRELLO_TOKEN'
  | 'TRELLO_LIST_ID'
  | 'TRELLO_DONE_LIST_ID';

const mutableUpdateSchema = z.object({
  DISCORD_TOKEN: z.string().trim().min(1).optional(),
  CLIENT_ID: z.string().trim().min(1).optional(),
  GUILD_ID: z.string().trim().min(1).optional(),
  NOTIFY_CHANNEL_ID: z.string().trim().optional(),
  GEMINI_API_KEY: z.string().trim().min(1).optional(),
  GEMINI_MODEL: z.string().trim().min(1).optional(),
  TRELLO_KEY: z.string().trim().min(1).optional(),
  TRELLO_TOKEN: z.string().trim().min(1).optional(),
  TRELLO_LIST_ID: z.string().trim().min(1).optional(),
  TRELLO_DONE_LIST_ID: z.string().trim().optional(),
});

export type ConfigUpdateInput = z.infer<typeof mutableUpdateSchema>;

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '(не задано)';
  }
  if (trimmed.length <= 6) {
    return '••••••';
  }
  return `••••••${trimmed.slice(-4)}`;
}

export function upsertEnvContent(
  existingContent: string,
  updates: Readonly<Record<string, string>>,
): string {
  const lines = existingContent ? existingContent.split(/\r?\n/) : [];
  const remaining = new Map(Object.entries(updates));

  const nextLines = lines.map((line) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    const key = match?.[1];
    if (key && remaining.has(key)) {
      const value = remaining.get(key) ?? '';
      remaining.delete(key);
      return `${key}=${value}`;
    }
    return line;
  });

  for (const [key, value] of remaining.entries()) {
    nextLines.push(`${key}=${value}`);
  }

  return `${nextLines.join('\n').replace(/\n+$/, '')}\n`;
}

export async function updateRuntimeConfig(
  rawUpdates: ConfigUpdateInput,
  envFilePath: string = path.resolve(process.cwd(), '.env'),
): Promise<{ updatedKeys: MutableConfigKey[]; requiresRestart: boolean }> {
  const parsed = mutableUpdateSchema.parse(rawUpdates);
  const cleanUpdates: Partial<Record<MutableConfigKey, string>> = {};

  for (const [key, value] of Object.entries(parsed) as Array<[MutableConfigKey, string | undefined]>) {
    if (value !== undefined) {
      cleanUpdates[key] = value;
    }
  }

  const updatedKeys = Object.keys(cleanUpdates) as MutableConfigKey[];
  if (updatedKeys.length === 0) {
    return { updatedKeys: [], requiresRestart: false };
  }

  let existingEnv = '';
  try {
    existingEnv = await fs.readFile(envFilePath, 'utf8');
  } catch {
    existingEnv = '';
  }

  const nextEnvContent = upsertEnvContent(
    existingEnv,
    cleanUpdates as Record<string, string>,
  );
  await fs.writeFile(envFilePath, nextEnvContent, 'utf8');

  Object.assign(config, cleanUpdates);

  const requiresRestart = updatedKeys.includes('DISCORD_TOKEN') || updatedKeys.includes('CLIENT_ID');
  return { updatedKeys, requiresRestart };
}
