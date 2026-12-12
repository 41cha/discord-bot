import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const TeamMemberSchema = z.object({
  name: z.string().trim().min(1, 'Імʼя учасника не може бути порожнім'),
  discordId: z.string().trim(),
  trelloMemberId: z.string().trim(),
});

const TeamListSchema = z.array(TeamMemberSchema);

export type TeamMember = z.infer<typeof TeamMemberSchema>;

export interface ResolvedAssignee {
  discordId?: string;
  trelloMemberId?: string;
}

const DEFAULT_TEAM_PATH = path.resolve(process.cwd(), 'team.json');
const MIN_PREFIX_LENGTH = 3;

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'h',
  ґ: 'g',
  д: 'd',
  е: 'e',
  є: 'ye',
  ж: 'zh',
  з: 'z',
  и: 'y',
  і: 'i',
  ї: 'yi',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ь: '',
  ю: 'yu',
  я: 'ya',
  ё: 'yo',
  э: 'e',
  ы: 'y',
  ъ: '',
};

function normalizeRaw(value: string): string {
  return value.trim().replace(/^@+/, '').replace(/\s+/g, ' ').toLowerCase();
}

function normalizeForComparison(value: string): string {
  const base = normalizeRaw(value);
  let transliterated = '';

  for (const char of base) {
    transliterated += CYRILLIC_TO_LATIN[char] ?? char;
  }

  return transliterated.replace(/ks/g, 'x').replace(/[^a-z0-9\s]/g, '').trim();
}

function toResolvedAssignee(member: TeamMember): ResolvedAssignee {
  const result: ResolvedAssignee = {};
  if (member.discordId) {
    result.discordId = member.discordId;
  }
  if (member.trelloMemberId) {
    result.trelloMemberId = member.trelloMemberId;
  }
  return result;
}

export function loadTeam(filePath: string = DEFAULT_TEAM_PATH): TeamMember[] {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Файл команди не знайдено: ${path.basename(filePath)}`);
  }

  const rawContent = fs.readFileSync(filePath, 'utf8');
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawContent);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Невалідний JSON у ${path.basename(filePath)}: ${message}`);
  }

  const validated = TeamListSchema.safeParse(parsedJson);
  if (!validated.success) {
    const issues = validated.error.issues
      .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Некоректна структура ${path.basename(filePath)}: ${issues}`);
  }

  return validated.data;
}

export function findBestNameMatch<T>(
  query: string | null | undefined,
  candidates: readonly T[],
  getNames: (candidate: T) => readonly string[],
): T | undefined {
  if (!query) {
    return undefined;
  }

  const rawQuery = normalizeRaw(query);
  if (!rawQuery) {
    return undefined;
  }

  const exactMatch = candidates.find((candidate) =>
    getNames(candidate).some((n) => normalizeRaw(n) === rawQuery),
  );
  if (exactMatch) {
    return exactMatch;
  }

  const normalizedQuery = normalizeForComparison(rawQuery);
  if (!normalizedQuery) {
    return undefined;
  }

  const translitMatch = candidates.find((candidate) =>
    getNames(candidate).some((n) => normalizeForComparison(n) === normalizedQuery),
  );
  if (translitMatch) {
    return translitMatch;
  }

  if (normalizedQuery.length >= MIN_PREFIX_LENGTH) {
    const prefixMatches = candidates.filter((candidate) =>
      getNames(candidate).some((n) => {
        const normalizedCandidate = normalizeForComparison(n);
        const firstToken = normalizedCandidate.split(' ')[0] ?? '';
        return (
          normalizedCandidate.startsWith(normalizedQuery) ||
          firstToken === normalizedQuery ||
          (firstToken.length >= MIN_PREFIX_LENGTH && normalizedQuery.startsWith(firstToken))
        );
      }),
    );

    if (prefixMatches.length === 1) {
      return prefixMatches[0];
    }
  }

  return undefined;
}

export function resolveAssignee(
  name: string | null | undefined,
  team?: readonly TeamMember[],
): ResolvedAssignee {
  if (!name || !normalizeRaw(name)) {
    return {};
  }

  const members = team ?? loadTeam();
  const matched = findBestNameMatch(name, members, (member) => [member.name]);
  if (matched) {
    return toResolvedAssignee(matched);
  }

  console.warn('[team] Не вдалося знайти відповідність у таблиці команди.');
  return {};
}

export function findTeamMemberByDiscordId(
  discordId: string,
  team?: readonly TeamMember[],
): TeamMember | undefined {
  const cleanId = discordId.trim();
  if (!cleanId) {
    return undefined;
  }

  const members = team ?? loadTeam();
  return members.find((member) => member.discordId === cleanId && member.discordId.length > 0);
}

export function findTeamMemberByTrelloId(
  trelloMemberId: string,
  team?: readonly TeamMember[],
): TeamMember | undefined {
  const cleanId = trelloMemberId.trim();
  if (!cleanId) {
    return undefined;
  }

  const members = team ?? loadTeam();
  return members.find(
    (member) => member.trelloMemberId === cleanId && member.trelloMemberId.length > 0,
  );
}
