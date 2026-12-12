import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DiscordAPIError,
  EmbedBuilder,
  type Client,
  type Guild,
  type GuildMember,
  type SendableChannels,
} from 'discord.js';
import {
  findBestNameMatch,
  findTeamMemberByTrelloId,
  loadTeam,
  type TeamMember,
} from '../../agent/team.js';
import { config } from '../../config.js';
import {
  getBoardLists,
  getBoardMembers,
  getListBoardId,
  getOpenBoardCards,
  type TrelloCard,
  type TrelloMember,
} from '../../trello/client.js';
import { KNESS_COLORS } from '../../utils/discordFormatter.js';

const UPCOMING_WINDOW_MS = 36 * 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_CHECK_HOUR_LOCAL = 9;
const MAX_DESCRIPTION_LENGTH = 3800;

interface CardWatchSnapshot {
  name: string;
  idList: string;
  dueComplete: boolean;
  remindedUpcomingForDue?: string;
  remindedOverdueDate?: string;
  notifiedDone?: boolean;
}

export interface TrelloWatchState {
  lastCheckedAt?: string;
  cards: Record<string, CardWatchSnapshot>;
}

export interface TrelloCheckSummary {
  checkedCardsCount: number;
  upcomingDmCount: number;
  overdueCount: number;
  completedCount: number;
  channelNotified: boolean;
}

interface ResolvedCardItem {
  card: TrelloCard;
  discordId?: string;
  assigneeLabel: string;
  dueIsoDay?: string;
}

function getWatchFilePath(): string {
  return path.resolve(process.cwd(), config.DATA_DIR, 'trello-watch.json');
}

function getMeetingsFilePath(): string {
  return path.resolve(process.cwd(), config.DATA_DIR, 'meetings.json');
}

async function readWatchState(filePath: string): Promise<TrelloWatchState> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { cards?: unknown }).cards === 'object' &&
      (parsed as { cards?: unknown }).cards !== null
    ) {
      return parsed as TrelloWatchState;
    }
  } catch {
    // Початковий запуск без файлу стану
  }
  return { cards: {} };
}

async function writeWatchState(filePath: string, state: TrelloWatchState): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(state, null, 2), 'utf8');
}

function formatIsoDayUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function formatDueHuman(due: string | null): string {
  if (!due) {
    return 'не визначено';
  }
  const match = due.match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match?.[1]) {
    return due;
  }
  const [y, m, d] = match[1].split('-').map(Number);
  const utc = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1));
  return new Intl.DateTimeFormat('uk-UA', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(utc);
}

async function resolveNotifyChannel(
  client: Client,
  fallbackChannel?: SendableChannels,
): Promise<SendableChannels | undefined> {
  const configuredId = config.NOTIFY_CHANNEL_ID.trim();
  if (configuredId) {
    const ch = await client.channels.fetch(configuredId).catch(() => null);
    if (ch && ch.isSendable()) {
      return ch;
    }
  }

  if (fallbackChannel) {
    return fallbackChannel;
  }

  try {
    const raw = await fs.readFile(getMeetingsFilePath(), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const last = parsed[parsed.length - 1] as { textChannelId?: unknown };
      if (typeof last?.textChannelId === 'string' && last.textChannelId) {
        const ch = await client.channels.fetch(last.textChannelId).catch(() => null);
        if (ch && ch.isSendable()) {
          return ch;
        }
      }
    }
  } catch {
    // Історії зустрічей ще немає
  }

  return undefined;
}

async function sendUserDm(
  client: Client,
  discordId: string,
  embed: EmbedBuilder,
): Promise<boolean> {
  try {
    const user = await client.users.fetch(discordId);
    await user.send({ embeds: [embed] });
    return true;
  } catch (error: unknown) {
    if (error instanceof DiscordAPIError && error.code === 50007) {
      console.warn(`[trello-watch] У користувача ${discordId} закриті DM (50007).`);
    } else {
      const msg = error instanceof Error ? error.message : String(error);
      console.warn(`[trello-watch] Не вдалося надіслати DM користувачу ${discordId}: ${msg}`);
    }
    return false;
  }
}

function resolveCardAssignee(
  card: TrelloCard,
  team: readonly TeamMember[],
  trelloMembersById: ReadonlyMap<string, TrelloMember>,
  guildMembers: readonly GuildMember[],
): { discordId?: string; assigneeLabel: string } {
  const trelloId = card.idMembers[0];
  if (!trelloId) {
    return { assigneeLabel: 'не призначено' };
  }

  const teamMember = findTeamMemberByTrelloId(trelloId, team);
  if (teamMember?.discordId) {
    return {
      discordId: teamMember.discordId,
      assigneeLabel: `<@${teamMember.discordId}>`,
    };
  }

  const trelloMember = trelloMembersById.get(trelloId);
  if (trelloMember && guildMembers.length > 0) {
    const matched = findBestNameMatch(trelloMember.fullName, guildMembers, (m) => [
      m.displayName,
      m.user.globalName ?? '',
      m.user.username,
    ]);
    if (matched) {
      return {
        discordId: matched.id,
        assigneeLabel: `<@${matched.id}>`,
      };
    }
  }

  return {
    assigneeLabel: trelloMember?.fullName ?? teamMember?.name ?? 'невідомий виконавець',
  };
}

export async function runDailyTrelloCheck(
  client: Client,
  options?: {
    fallbackChannel?: SendableChannels;
    guild?: Guild;
    now?: Date;
  },
): Promise<TrelloCheckSummary> {
  const now = options?.now ?? new Date();
  const todayIso = formatIsoDayUtc(now);
  const tomorrowIso = formatIsoDayUtc(new Date(now.getTime() + ONE_DAY_MS));
  const watchPath = getWatchFilePath();
  const prevState = await readWatchState(watchPath);
  const hasPreviousRun = Boolean(prevState.lastCheckedAt);

  const todoListId = config.TRELLO_LIST_ID;
  const boardId = await getListBoardId(todoListId);
  const [lists, cards, trelloMembers] = await Promise.all([
    getBoardLists(boardId),
    getOpenBoardCards(boardId),
    getBoardMembers(boardId),
  ]);

  const doneListId =
    config.TRELLO_DONE_LIST_ID.trim() ||
    lists.find((l) => /^(готово|done|completed|виконано)$/i.test(l.name.trim()))?.id ||
    '';

  let team: TeamMember[] = [];
  try {
    team = loadTeam();
  } catch {
    team = [];
  }

  let guildMembers: GuildMember[] = [];
  const targetGuild = options?.guild ?? client.guilds.cache.get(config.GUILD_ID);
  if (targetGuild) {
    const fetched = await targetGuild.members.fetch().catch(() => null);
    if (fetched) {
      guildMembers = Array.from(fetched.values()).filter((m) => !m.user.bot);
    }
  }

  const trelloMembersById = new Map(trelloMembers.map((m) => [m.id, m]));
  const nextCards: Record<string, CardWatchSnapshot> = {};

  const upcomingItems: ResolvedCardItem[] = [];
  const overdueItems: ResolvedCardItem[] = [];
  const completedItems: ResolvedCardItem[] = [];

  for (const card of cards) {
    const prev = prevState.cards[card.id];
    const isDone = Boolean(card.dueComplete || (doneListId && card.idList === doneListId));
    const { discordId, assigneeLabel } = resolveCardAssignee(
      card,
      team,
      trelloMembersById,
      guildMembers,
    );

    const snapshot: CardWatchSnapshot = {
      name: card.name,
      idList: card.idList,
      dueComplete: card.dueComplete,
      remindedUpcomingForDue: prev?.remindedUpcomingForDue,
      remindedOverdueDate: prev?.remindedOverdueDate,
      notifiedDone: prev?.notifiedDone,
    };

    if (isDone) {
      const transitionedToDone = prev ? !prev.notifiedDone : hasPreviousRun;
      if (transitionedToDone) {
        completedItems.push({ card, discordId, assigneeLabel });
      }
      snapshot.notifiedDone = true;
      nextCards[card.id] = snapshot;
      continue;
    }

    snapshot.notifiedDone = false;

    if (card.due) {
      const dueDate = new Date(card.due);
      if (!Number.isNaN(dueDate.getTime())) {
        const diffMs = dueDate.getTime() - now.getTime();
        const dueDayIso = formatIsoDayUtc(dueDate);

        if (diffMs < 0) {
          if (prev?.remindedOverdueDate !== todayIso) {
            overdueItems.push({ card, discordId, assigneeLabel, dueIsoDay: dueDayIso });
            snapshot.remindedOverdueDate = todayIso;
          }
        } else if (
          card.idList === todoListId &&
          (diffMs <= UPCOMING_WINDOW_MS || dueDayIso === tomorrowIso) &&
          prev?.remindedUpcomingForDue !== dueDayIso
        ) {
          upcomingItems.push({ card, discordId, assigneeLabel, dueIsoDay: dueDayIso });
          snapshot.remindedUpcomingForDue = dueDayIso;
        }
      }
    }

    nextCards[card.id] = snapshot;
  }

  // 1. За 1 день до дедлайну (не розпочата задача) — нагадування ТІЛЬКИ одному користувачу в DM
  let upcomingDmCount = 0;
  for (const item of upcomingItems) {
    if (!item.discordId) {
      continue;
    }
    const dmEmbed = new EmbedBuilder()
      .setColor(KNESS_COLORS.SOLAR_AMBER)
      .setTitle('⏳ Нагадування: дедлайн вже завтра')
      .setDescription(
        `Задача **[${item.card.name}](${item.card.shortUrl})** досі не розпочата (лежить у «Треба зробити»).\nДедлайн: **${formatDueHuman(item.card.due)}**.`,
      )
      .setTimestamp();

    const sent = await sendUserDm(client, item.discordId, dmEmbed);
    if (sent) {
      upcomingDmCount += 1;
    }
  }

  // 2. Прострочена задача — пінг у DM людині + пінг у загальний чат
  for (const item of overdueItems) {
    if (!item.discordId) {
      continue;
    }
    const dmEmbed = new EmbedBuilder()
      .setColor(KNESS_COLORS.LIVE_RED)
      .setTitle('🚨 Прострочений дедлайн задачі!')
      .setDescription(
        `Дедлайн по задачі **[${item.card.name}](${item.card.shortUrl})** вже минув (**${formatDueHuman(item.card.due)}**), а вона досі не завершена.`,
      )
      .setTimestamp();

    await sendUserDm(client, item.discordId, dmEmbed);
  }

  let channelNotified = false;
  if (overdueItems.length > 0 || completedItems.length > 0) {
    const channel = await resolveNotifyChannel(client, options?.fallbackChannel);
    if (channel) {
      const embeds: EmbedBuilder[] = [];

      if (overdueItems.length > 0) {
        const lines = overdueItems.map(
          (item, idx) =>
            `${idx + 1}. **[${item.card.name}](${item.card.shortUrl})** — ${item.assigneeLabel}\nДедлайн минув: **${formatDueHuman(item.card.due)}** (задача не рухається)`,
        );
        embeds.push(
          new EmbedBuilder()
            .setColor(KNESS_COLORS.LIVE_RED)
            .setTitle(`🚨 Прострочені задачі в Trello · ${overdueItems.length}`)
            .setDescription(lines.join('\n\n').slice(0, MAX_DESCRIPTION_LENGTH))
            .setTimestamp(),
        );
      }

      if (completedItems.length > 0) {
        const lines = completedItems.map(
          (item, idx) =>
            `${idx + 1}. **[${item.card.name}](${item.card.shortUrl})** — ${item.assigneeLabel} ✅`,
        );
        embeds.push(
          new EmbedBuilder()
            .setColor(KNESS_COLORS.ENERGY_GREEN)
            .setTitle(`🎉 Виконані задачі · ${completedItems.length}`)
            .setDescription(lines.join('\n\n').slice(0, MAX_DESCRIPTION_LENGTH))
            .setTimestamp(),
        );
      }

      await channel.send({ embeds });
      channelNotified = true;
    }
  }

  await writeWatchState(watchPath, {
    lastCheckedAt: now.toISOString(),
    cards: nextCards,
  });

  return {
    checkedCardsCount: cards.length,
    upcomingDmCount,
    overdueCount: overdueItems.length,
    completedCount: completedItems.length,
    channelNotified,
  };
}

function msUntilNextDailyRun(now: Date = new Date()): number {
  const next = new Date(now);
  next.setHours(DAILY_CHECK_HOUR_LOCAL, 0, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  return next.getTime() - now.getTime();
}

export function startDailyTrelloScheduler(client: Client): void {
  const delayMs = msUntilNextDailyRun();

  const runAndReschedule = (): void => {
    runDailyTrelloCheck(client).catch((error: unknown) => {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`[trello-watch] Помилка щоденної перевірки Trello: ${msg}`);
    });
  };

  const firstTimer = setTimeout(() => {
    runAndReschedule();
    const interval = setInterval(runAndReschedule, ONE_DAY_MS);
    interval.unref();
  }, delayMs);
  firstTimer.unref();

  const hoursLeft = Math.round((delayMs / 3_600_000) * 10) / 10;
  console.log(`[trello-watch] Щоденний трекер Trello активовано (наступний запуск через ~${hoursLeft} год о 09:00).`);
}
