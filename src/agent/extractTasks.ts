import { GoogleGenerativeAI, SchemaType, type ResponseSchema } from '@google/generative-ai';
import { z } from 'zod';
import { config } from '../config.js';
import { findBestNameMatch } from './team.js';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE_REGEX.test(value)) {
    return false;
  }

  const parts = value.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);

  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export const TaskSchema = z.object({
  title: z.string().trim().min(1, 'Назва задачі не може бути порожньою'),
  assignee: z.string().trim().min(1).nullable(),
  due: z
    .string()
    .trim()
    .refine(isValidIsoCalendarDate, {
      message: 'Дедлайн має бути валідною датою у форматі YYYY-MM-DD або null',
    })
    .nullable(),
  description: z.string().trim(),
});

export type Task = z.infer<typeof TaskSchema>;

const TasksResponseSchema = z.object({
  tasks: z.array(TaskSchema),
});

const geminiTasksSchema: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    tasks: {
      type: SchemaType.ARRAY,
      description: 'Список задач, витягнутих виключно з тексту follow-up.',
      items: {
        type: SchemaType.OBJECT,
        properties: {
          title: {
            type: SchemaType.STRING,
            description: 'Коротка назва задачі (дія + обʼєкт).',
          },
          assignee: {
            type: SchemaType.STRING,
            nullable: true,
            description:
              'Точне імʼя відповідального зі списку participants, або null якщо не визначено чи відсутнє у списку.',
          },
          due: {
            type: SchemaType.STRING,
            nullable: true,
            description: 'Дата дедлайну у форматі YYYY-MM-DD або null, якщо дата не визначена.',
          },
          description: {
            type: SchemaType.STRING,
            description:
              'Стислий контекст і деталі задачі виключно з тексту follow-up (порожній рядок "", якщо деталей немає).',
          },
        },
        required: ['title', 'assignee', 'due', 'description'],
      },
    },
  },
  required: ['tasks'],
};

function sanitizeGeminiError(message: string): string {
  return message.replaceAll(config.GEMINI_API_KEY, '[REDACTED]');
}

function formatDateYyyyMmDd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getUkrainianWeekday(date: Date): string {
  return new Intl.DateTimeFormat('uk-UA', { weekday: 'long' }).format(date);
}

export function stripMarkdownCodeFences(rawText: string): string {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fencedMatch?.[1] !== undefined) {
    return fencedMatch[1].trim();
  }
  return trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function buildSystemInstruction(participants: readonly string[], today: Date): string {
  const todayStr = formatDateYyyyMmDd(today);
  const weekday = getUkrainianWeekday(today);
  const participantsList =
    participants.length > 0 ? participants.map((p) => `"${p}"`).join(', ') : '(список порожній)';

  return [
    'Ти — точний асистент для екстракції задач із тексту follow-up після робочої зустрічі.',
    'Правила:',
    '1. Відповідай ЛИШЕ валідним JSON формату {"tasks": [...]} без жодного зайвого тексту чи пояснень.',
    '2. Використовуй ТІЛЬКИ факти з переданого тексту follow-up. Нічого не вигадуй і не домислюй.',
    `3. Поле "assignee": вибирай ТІЛЬКИ точний рядок зі списку participants: [${participantsList}]. Якщо відповідального не вказано, їх кілька без однозначного вибору, або людини немає у списку participants — став null.`,
    `4. Поле "due": перетворюй відносні або згадані дати на формат YYYY-MM-DD, відштовхуючись від сьогоднішньої дати: ${todayStr} (${weekday}). Якщо дедлайну немає або формулювання надто розмите без можливості визначити календарну дату (наприклад, "потім", "коли буде час") — став null.`,
    '5. Поле "title": коротка чітка назва дії.',
    '6. Поле "description": додаткові деталі та контекст із follow-up (якщо деталей немає — порожній рядок "").',
    '7. Якщо у follow-up немає жодної задачі — поверни {"tasks": []}.',
    '',
    'Приклад 1 (сьогодні 2026-12-12, субота; participants: ["Олена", "Максим"]):',
    'Follow-up: "Максим має оновити алерти телеметрії до понеділка, поріг затримки 500мс. Також варто колись прибрати старі логи."',
    'Відповідь:',
    '{"tasks":[{"title":"Оновити алерти телеметрії","assignee":"Максим","due":"2026-12-14","description":"Налаштувати поріг затримки 500мс."},{"title":"Прибрати старі логи","assignee":null,"due":null,"description":""}]}',
    '',
    'Приклад 2 (сьогодні 2026-12-12, субота; participants: ["Олена"]):',
    'Follow-up: "Ігор пообіцяв перевірити доступи до тестового стенду без конкретного терміну."',
    'Відповідь:',
    '{"tasks":[{"title":"Перевірити доступи до тестового стенду","assignee":null,"due":null,"description":"Виконавець Ігор не входить до списку participants, термін не вказано."}]}',
  ].join('\n');
}

function parseAndValidateTasks(
  rawText: string,
  allowedParticipants: ReadonlySet<string>,
): { ok: true; tasks: Task[] } | { ok: false; reason: string } {
  const cleaned = stripMarkdownCodeFences(rawText);

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: `Невалідний JSON від Gemini: ${msg}` };
  }

  const zodResult = TasksResponseSchema.safeParse(parsedJson);
  if (!zodResult.success) {
    const issues = zodResult.error.issues
      .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('; ');
    return { ok: false, reason: `Відповідь не пройшла Zod-валідацію: ${issues}` };
  }

  const participantsArray = Array.from(allowedParticipants);
  const normalizedTasks = zodResult.data.tasks.map((task) => {
    let matchedAssignee: string | null = null;
    if (task.assignee !== null) {
      if (allowedParticipants.has(task.assignee)) {
        matchedAssignee = task.assignee;
      } else {
        matchedAssignee =
          findBestNameMatch(task.assignee, participantsArray, (p) => [p]) ?? null;
      }
    }
    return {
      ...task,
      assignee: matchedAssignee,
    };
  });

  return { ok: true, tasks: normalizedTasks };
}

export async function extractTasks(
  followUpText: string,
  participants: string[],
  today: Date = new Date(),
): Promise<Task[]> {
  const cleanFollowUp = followUpText.trim();
  if (!cleanFollowUp) {
    return [];
  }

  if (Number.isNaN(today.getTime())) {
    throw new Error('Параметр today має бути валідною датою');
  }

  const normalizedParticipants = participants.map((name) => name.trim()).filter(Boolean);
  const allowedParticipants = new Set(normalizedParticipants);
  const systemInstruction = buildSystemInstruction(normalizedParticipants, today);

  const genAI = new GoogleGenerativeAI(config.GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({
    model: config.GEMINI_MODEL,
    systemInstruction,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: geminiTasksSchema,
      temperature: 0.1,
    },
  });

  let lastFailureReason = 'Невідома помилка валідації';

  for (let attempt = 0; attempt <= 1; attempt += 1) {
    const prompt =
      attempt === 0
        ? `Текст follow-up зустрічі:\n\n${cleanFollowUp}`
        : [
            `Текст follow-up зустрічі:\n\n${cleanFollowUp}`,
            '',
            `Попередня відповідь була невалідною (${lastFailureReason}).`,
            'Поверни суворо валідний JSON {"tasks": [...]} за схемою, без markdown-обгорток.',
          ].join('\n');

    let responseText: string;
    try {
      const result = await model.generateContent(prompt, {
        timeout: config.GEMINI_TIMEOUT_MS,
        signal: AbortSignal.timeout(config.GEMINI_TIMEOUT_MS),
      });
      responseText = result.response.text();
    } catch (error: unknown) {
      const rawMessage = error instanceof Error ? error.message : String(error);
      throw new Error(`Помилка виклику Gemini API: ${sanitizeGeminiError(rawMessage)}`);
    }

    const validation = parseAndValidateTasks(responseText, allowedParticipants);
    if (validation.ok) {
      return validation.tasks;
    }

    lastFailureReason = validation.reason;
  }

  throw new Error(
    `Не вдалося отримати валідний список задач від Gemini після 2 спроб: ${lastFailureReason}`,
  );
}
