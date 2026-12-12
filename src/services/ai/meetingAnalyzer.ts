import fs from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenerativeAI, SchemaType, type Part, type ResponseSchema } from '@google/generative-ai';
import { GoogleAIFileManager } from '@google/generative-ai/server';
import { z } from 'zod';
import { config } from '../../config.js';
import type { FollowUpResult, ParticipantMeta } from '../../types/meeting.js';

const INLINE_AUDIO_MAX_BYTES = 15 * 1024 * 1024;
const RETRY_BACKOFF_MS = [2_000, 4_000, 8_000] as const;

const FollowUpActionItemSchema = z.object({
  assignee_id: z.string().nullable(),
  assignee_name: z.string(),
  task: z.string(),
  deadline: z.string(),
  priority: z.enum(['high', 'medium', 'low']),
});

const FollowUpResultSchema = z.object({
  meeting_title: z.string(),
  language: z.enum(['uk', 'en', 'mixed']),
  summary: z.string(),
  decisions: z.array(z.string()),
  action_items: z.array(FollowUpActionItemSchema),
  open_questions: z.array(z.string()),
  transcript: z.string().optional().default(''),
});

const meetingFollowUpSchema: ResponseSchema = {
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
      description: 'Структурований підсумок зустрічі з головним контекстом і результатом.',
    },
    decisions: {
      type: SchemaType.ARRAY,
      items: { type: SchemaType.STRING },
      description: 'Список прийнятих рішень або [] якщо їх не було.',
    },
    action_items: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          assignee_id: {
            type: SchemaType.STRING,
            nullable: true,
            description: 'Точний Discord userId зі списку учасників або null.',
          },
          assignee_name: {
            type: SchemaType.STRING,
            description: 'Імʼя відповідального (або "Не визначено", якщо assignee_id === null).',
          },
          task: {
            type: SchemaType.STRING,
            description: 'Конкретна дія, яку потрібно виконати.',
          },
          deadline: {
            type: SchemaType.STRING,
            description: 'Дедлайн у форматі YYYY-MM-DD (від дати зустрічі) або "не визначено".',
          },
          priority: {
            type: SchemaType.STRING,
            format: 'enum',
            enum: ['high', 'medium', 'low'],
            description: 'Пріоритет задачі.',
          },
        },
        required: ['assignee_id', 'assignee_name', 'task', 'deadline', 'priority'],
      },
    },
    open_questions: {
      type: SchemaType.ARRAY,
      items: { type: SchemaType.STRING },
      description: 'Питання, що залишились невирішеними.',
    },
    transcript: {
      type: SchemaType.STRING,
      description:
        'Повний хронологічний транскрипт зустрічі з іменами спікерів і таймкодами (формат "[MM:SS] Імʼя: репліка") на основі аудіо та Speaker Timeline Manifest.',
    },
  },
  required: [
    'meeting_title',
    'language',
    'summary',
    'decisions',
    'action_items',
    'open_questions',
    'transcript',
  ],
};

function sanitizeError(message: string): string {
  return message.replaceAll(config.GEMINI_API_KEY, '[REDACTED]');
}

function isTransientError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('429') ||
    message.includes('503') ||
    message.includes('ECONNRESET') ||
    message.includes('ETIMEDOUT') ||
    message.includes('fetch failed')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function buildMeetingPrompt(manifest: string, meetingDate: Date): string {
  const dateIso = meetingDate.toISOString().slice(0, 10);
  const weekday = new Intl.DateTimeFormat('uk-UA', { weekday: 'long' }).format(meetingDate);
  const languageHint =
    config.DEFAULT_LANGUAGE === 'auto'
      ? 'Мова підсумку: мова самої розмови.'
      : `Мова підсумку за замовчуванням: ${config.DEFAULT_LANGUAGE}.`;

  return [
    'Проаналізуй аудіозапис робочої зустрічі та хронологію реплік спікерів (Speaker Timeline Manifest).',
    `Дата зустрічі: ${dateIso} (${weekday}).`,
    languageHint,
    'Вимоги:',
    '- Відповідай суворо за JSON-схемою.',
    '- Для assignee_id використовуй ЛИШЕ точні userId зі списку учасників; якщо виконавець неясний — став null і assignee_name="не визначено".',
    '- Якщо спікер каже від першої особи («я зроблю», «беру на себе», «мені треба»), призначай задачу на цього спікера з Speaker Timeline Manifest.',
    '- Якщо в розмові звучить скорочене імʼя або варіант імені (наприклад, «Вова»/«Володя» для «Володимир Дзіміна», «Макс» для «Максим»), зістав його з учасником зі списку та підстав його точний userId і displayName.',
    '- Дедлайни перетворюй у YYYY-MM-DD від дати зустрічі або став "не визначено", якщо термін не озвучено.',
    '- Поле "transcript": сформуй повний хронологічний транскрипт розмови з іменами спікерів із Speaker Timeline Manifest у форматі "[MM:SS] Імʼя: текст репліки" (кожна репліка з нового рядка).',
    '- Нічого не вигадуй, спирайся лише на почуте в аудіо та маніфест.',
    '',
    manifest,
  ].join('\n');
}

export async function analyzeMeetingAudio(
  wavPath: string,
  manifest: string,
  participants: readonly ParticipantMeta[],
  meetingDate: Date,
): Promise<FollowUpResult> {
  const stat = await fs.stat(wavPath);
  const genAI = new GoogleGenerativeAI(config.GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({
    model: config.GEMINI_MODEL,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: meetingFollowUpSchema,
      temperature: 0.2,
    },
  });

  const prompt = buildMeetingPrompt(manifest, meetingDate);
  const validUserIds = new Set(participants.map((p) => p.userId));

  let uploadedFileName: string | undefined;
  let fileManager: GoogleAIFileManager | undefined;

  try {
    let audioPart: Part;

    if (stat.size > INLINE_AUDIO_MAX_BYTES) {
      fileManager = new GoogleAIFileManager(config.GEMINI_API_KEY);
      try {
        const uploaded = await Promise.race([
          fileManager.uploadFile(wavPath, {
            mimeType: 'audio/wav',
            displayName: path.basename(wavPath),
          }),
          new Promise<never>((_, reject) => {
            setTimeout(
              () => reject(new Error('Таймаут завантаження аудіо в Gemini File API')),
              config.GEMINI_TIMEOUT_MS,
            );
          }),
        ]);
        uploadedFileName = uploaded.file.name;
        audioPart = {
          fileData: {
            mimeType: uploaded.file.mimeType,
            fileUri: uploaded.file.uri,
          },
        };
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        throw new Error(`Помилка завантаження аудіо в Gemini File API: ${sanitizeError(msg)}`);
      }
    } else {
      const audioBytes = await fs.readFile(wavPath);
      audioPart = {
        inlineData: {
          mimeType: 'audio/wav',
          data: audioBytes.toString('base64'),
        },
      };
    }

    let lastError: unknown;
    for (let attempt = 0; attempt <= RETRY_BACKOFF_MS.length; attempt += 1) {
      try {
        const result = await model.generateContent([audioPart, prompt], {
          timeout: config.GEMINI_TIMEOUT_MS,
          signal: AbortSignal.timeout(config.GEMINI_TIMEOUT_MS),
        });
        const rawJson: unknown = JSON.parse(result.response.text());
        const validated = FollowUpResultSchema.parse(rawJson);

        return {
          ...validated,
          action_items: validated.action_items.map((item) => ({
            ...item,
            assignee_id:
              item.assignee_id !== null && validUserIds.has(item.assignee_id)
                ? item.assignee_id
                : null,
          })),
        };
      } catch (error: unknown) {
        lastError = error;
        const backoff = RETRY_BACKOFF_MS[attempt];
        if (backoff !== undefined && isTransientError(error)) {
          await sleep(backoff);
          continue;
        }
        break;
      }
    }

    const message = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(`Помилка аналізу зустрічі в Gemini: ${sanitizeError(message)}`);
  } finally {
    if (fileManager && uploadedFileName) {
      await fileManager.deleteFile(uploadedFileName).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[ai] Не вдалося видалити файл із Gemini File API: ${sanitizeError(msg)}`);
      });
    }
  }
}

export function formatFollowUpText(followUp: FollowUpResult): string {
  const sections: string[] = [
    `Підсумки зустрічі: ${followUp.meeting_title}`,
    '',
    'Коротко:',
    followUp.summary,
  ];

  if (followUp.decisions.length > 0) {
    sections.push('', 'Прийняті рішення:');
    for (const decision of followUp.decisions) {
      sections.push(`- ${decision}`);
    }
  }

  if (followUp.action_items.length > 0) {
    sections.push('', 'Задачі:');
    for (const item of followUp.action_items) {
      const who = item.assignee_name || 'не визначено';
      const due = item.deadline || 'не визначено';
      sections.push(`- [${who}] ${item.task} (дедлайн: ${due}, пріоритет: ${item.priority})`);
    }
  }

  if (followUp.open_questions.length > 0) {
    sections.push('', 'Відкриті питання:');
    for (const question of followUp.open_questions) {
      sections.push(`- ${question}`);
    }
  }

  return sections.join('\n');
}
