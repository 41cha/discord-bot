import { z } from 'zod';
import { config } from '../config.js';

const TRELLO_BASE_URL = 'https://api.trello.com/1';
const REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_429_RETRY_DELAY_MS = 1_500;
const MAX_429_RETRY_DELAY_MS = 10_000;

const trelloBoardSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  shortUrl: z.string(),
  closed: z.boolean(),
});

const trelloListSchema = z.object({
  id: z.string(),
  name: z.string(),
  closed: z.boolean(),
});

const trelloMemberSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  username: z.string(),
});

const createdTrelloCardSchema = z.object({
  id: z.string(),
  url: z.string(),
  shortUrl: z.string(),
});

const trelloCardSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  shortUrl: z.string(),
  due: z.string().nullable(),
  dueComplete: z.boolean().optional().default(false),
  closed: z.boolean(),
  idMembers: z.array(z.string()),
  idList: z.string().optional().default(''),
});

const trelloListBoardSchema = z.object({
  idBoard: z.string(),
});

export type TrelloBoard = z.infer<typeof trelloBoardSchema>;
export type TrelloList = z.infer<typeof trelloListSchema>;
export type TrelloMember = z.infer<typeof trelloMemberSchema>;
export type CreatedTrelloCard = z.infer<typeof createdTrelloCardSchema>;
export type TrelloCard = z.infer<typeof trelloCardSchema>;

export interface CreateCardInput {
  listId: string;
  name: string;
  desc: string;
  due?: Date | string | null;
  memberIds?: string[];
}

function sanitizeSecrets(text: string): string {
  return text
    .replaceAll(config.TRELLO_KEY, '[REDACTED]')
    .replaceAll(config.TRELLO_TOKEN, '[REDACTED]')
    .replace(/([?&](?:key|token)=)[^&\s]+/gi, '$1[REDACTED]');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function resolveRetryDelayMs(retryAfterHeader: string | null): number {
  if (!retryAfterHeader) {
    return DEFAULT_429_RETRY_DELAY_MS;
  }

  const seconds = Number(retryAfterHeader);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(Math.max(Math.round(seconds * 1000), 500), MAX_429_RETRY_DELAY_MS);
  }

  return DEFAULT_429_RETRY_DELAY_MS;
}

function formatDueIso8601(due: Date | string): string {
  if (due instanceof Date) {
    if (Number.isNaN(due.getTime())) {
      throw new Error('Некоректна дата дедлайну (Date)');
    }
    return due.toISOString();
  }

  const trimmed = due.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsedDateOnly = new Date(`${trimmed}T12:00:00.000Z`);
    if (Number.isNaN(parsedDateOnly.getTime())) {
      throw new Error(`Некоректна дата дедлайну: ${trimmed}`);
    }
    return parsedDateOnly.toISOString();
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Некоректна дата дедлайну: ${trimmed}`);
  }
  return parsed.toISOString();
}

function buildTrelloUrl(path: string, query?: Record<string, string>): URL {
  const url = new URL(`${TRELLO_BASE_URL}${path}`);
  if (query) {
    for (const [paramKey, paramValue] of Object.entries(query)) {
      url.searchParams.set(paramKey, paramValue);
    }
  }
  url.searchParams.set('key', config.TRELLO_KEY);
  url.searchParams.set('token', config.TRELLO_TOKEN);
  return url;
}

async function trelloRequest<T>(
  path: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  options?: {
    method?: 'GET' | 'POST';
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  },
): Promise<T> {
  const url = buildTrelloUrl(path, options?.query);
  const method = options?.method ?? 'GET';
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  let serializedBody: string | undefined;

  if (options?.body) {
    headers['Content-Type'] = 'application/json';
    serializedBody = JSON.stringify(options.body);
  }

  for (let attempt = 0; attempt <= 1; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: serializedBody,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error: unknown) {
      const rawMessage = error instanceof Error ? error.message : String(error);
      throw new Error(`Trello network error: ${sanitizeSecrets(rawMessage)}`);
    }

    if (response.status === 429 && attempt === 0) {
      const delayMs = resolveRetryDelayMs(response.headers.get('retry-after'));
      await sleep(delayMs);
      continue;
    }

    if (!response.ok) {
      const rawBody = await response.text().catch(() => '');
      const safeBody = sanitizeSecrets(rawBody.trim());
      const statusTextPart = response.statusText ? ` ${response.statusText}` : '';
      throw new Error(
        `Trello API error ${response.status}${statusTextPart}${safeBody ? `: ${safeBody}` : ''}`,
      );
    }

    const json: unknown = await response.json();
    return schema.parse(json);
  }

  throw new Error('Trello API error: вичерпано кількість спроб');
}

export async function getMyBoards(): Promise<TrelloBoard[]> {
  return trelloRequest('/members/me/boards', z.array(trelloBoardSchema), {
    query: {
      fields: 'id,name,url,shortUrl,closed',
    },
  });
}

export async function getBoardLists(boardId: string): Promise<TrelloList[]> {
  const cleanBoardId = boardId.trim();
  if (!cleanBoardId) {
    throw new Error('boardId не може бути порожнім');
  }

  return trelloRequest(`/boards/${encodeURIComponent(cleanBoardId)}/lists`, z.array(trelloListSchema), {
    query: {
      fields: 'id,name,closed',
    },
  });
}

export async function getBoardMembers(boardId: string): Promise<TrelloMember[]> {
  const cleanBoardId = boardId.trim();
  if (!cleanBoardId) {
    throw new Error('boardId не може бути порожнім');
  }

  return trelloRequest(
    `/boards/${encodeURIComponent(cleanBoardId)}/members`,
    z.array(trelloMemberSchema),
    {
      query: {
        fields: 'id,fullName,username',
      },
    },
  );
}

export async function createCard(input: CreateCardInput): Promise<CreatedTrelloCard> {
  const cleanListId = input.listId.trim();
  if (!cleanListId) {
    throw new Error('listId не може бути порожнім');
  }

  const payload: Record<string, unknown> = {
    idList: cleanListId,
    name: input.name,
    desc: input.desc,
  };

  if (input.due !== undefined && input.due !== null && input.due !== '') {
    payload.due = formatDueIso8601(input.due);
  }

  const memberIds = input.memberIds?.map((id) => id.trim()).filter(Boolean) ?? [];
  if (memberIds.length > 0) {
    payload.idMembers = memberIds;
  }

  return trelloRequest('/cards', createdTrelloCardSchema, {
    method: 'POST',
    body: payload,
  });
}

export async function getOpenListCards(listId: string): Promise<TrelloCard[]> {
  const cleanListId = listId.trim();
  if (!cleanListId) {
    throw new Error('listId не може бути порожнім');
  }

  const cards = await trelloRequest(
    `/lists/${encodeURIComponent(cleanListId)}/cards`,
    z.array(trelloCardSchema),
    {
      query: {
        fields: 'id,name,url,shortUrl,due,dueComplete,closed,idMembers,idList',
      },
    },
  );

  return cards.filter((card) => !card.closed);
}

export async function getOpenBoardCards(boardId: string): Promise<TrelloCard[]> {
  const cleanBoardId = boardId.trim();
  if (!cleanBoardId) {
    throw new Error('boardId не може бути порожнім');
  }

  const cards = await trelloRequest(
    `/boards/${encodeURIComponent(cleanBoardId)}/cards/open`,
    z.array(trelloCardSchema),
    {
      query: {
        fields: 'id,name,url,shortUrl,due,dueComplete,closed,idMembers,idList',
      },
    },
  );

  return cards.filter((card) => !card.closed);
}

export async function getListBoardId(listId: string): Promise<string> {
  const cleanListId = listId.trim();
  if (!cleanListId) {
    throw new Error('listId не може бути порожнім');
  }

  const data = await trelloRequest(
    `/lists/${encodeURIComponent(cleanListId)}`,
    trelloListBoardSchema,
    {
      query: {
        fields: 'idBoard',
      },
    },
  );

  return data.idBoard;
}
