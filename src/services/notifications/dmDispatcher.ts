import { DiscordAPIError, EmbedBuilder, type Client } from 'discord.js';
import type { FollowUpActionItem, FollowUpResult } from '../../types/meeting.js';
import { KNESS_COLORS, buildDmFallbackEmbed } from '../../utils/discordFormatter.js';

export interface DmDispatchSummary {
  sentCount: number;
  fallbackUsers: Array<{ userId: string; items: FollowUpActionItem[] }>;
}

export interface CreatedCardDmItem {
  title: string;
  due: string | null;
  discordId?: string;
  cardUrl?: string;
}

export interface CreatedCardDmSummary {
  sentCount: number;
  fallbackUsers: Array<{ userId: string; items: CreatedCardDmItem[] }>;
}

function formatDueText(due: string | null): string {
  if (!due) {
    return 'не визначено';
  }
  const match = due.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return due;
  }
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) {
    return due;
  }
  return new Intl.DateTimeFormat('uk-UA', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export async function dispatchActionItemDms(
  client: Client,
  followUp: FollowUpResult,
  guildName: string,
): Promise<DmDispatchSummary> {
  const byUser = new Map<string, FollowUpActionItem[]>();

  for (const item of followUp.action_items) {
    if (!item.assignee_id) {
      continue;
    }
    const existing = byUser.get(item.assignee_id) ?? [];
    existing.push(item);
    byUser.set(item.assignee_id, existing);
  }

  let sentCount = 0;
  const fallbackUsers: Array<{ userId: string; items: FollowUpActionItem[] }> = [];

  for (const [userId, items] of byUser.entries()) {
    const lines = items.map(
      (item, idx) =>
        `${idx + 1}. **${item.task}**\nПріоритет: \`${item.priority}\` • Дедлайн: ${item.deadline || 'не визначено'}`,
    );

    const dmEmbed = new EmbedBuilder()
      .setColor(KNESS_COLORS.TECH_NAVY)
      .setAuthor({ name: 'KNESS Meeting Assistant · Ваші задачі' })
      .setTitle(`📌 ${followUp.meeting_title}`.slice(0, 256))
      .setDescription(lines.join('\n\n').slice(0, 3800))
      .setFooter({ text: `Сервер: ${guildName}`.slice(0, 150) })
      .setTimestamp();

    try {
      const user = await client.users.fetch(userId);
      await user.send({ embeds: [dmEmbed] });
      sentCount += 1;
    } catch (error: unknown) {
      if (error instanceof DiscordAPIError && error.code === 50007) {
        console.warn(`[dm] У користувача ${userId} закриті особисті повідомлення (50007).`);
      } else {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[dm] Помилка надсилання DM користувачу ${userId}: ${message}`);
      }
      fallbackUsers.push({ userId, items });
    }
  }

  return { sentCount, fallbackUsers };
}

export async function dispatchCreatedCardDms(
  client: Client,
  items: readonly CreatedCardDmItem[],
  meetingTitle: string,
  guildName: string,
): Promise<CreatedCardDmSummary> {
  const byUser = new Map<string, CreatedCardDmItem[]>();

  for (const item of items) {
    if (!item.discordId) {
      continue;
    }
    const existing = byUser.get(item.discordId) ?? [];
    existing.push(item);
    byUser.set(item.discordId, existing);
  }

  let sentCount = 0;
  const fallbackUsers: Array<{ userId: string; items: CreatedCardDmItem[] }> = [];

  for (const [userId, userItems] of byUser.entries()) {
    const lines = userItems.map((item, idx) => {
      const dueText = formatDueText(item.due);
      const linkText = item.cardUrl
        ? `[Відкрити картку в Trello](${item.cardUrl})`
        : '❌ Картку не створено';
      return `${idx + 1}. **${item.title}**\nДедлайн: ${dueText} • ${linkText}`;
    });

    const dmEmbed = new EmbedBuilder()
      .setColor(KNESS_COLORS.TECH_NAVY)
      .setAuthor({ name: 'KNESS Meeting Assistant · Ваші задачі в Trello' })
      .setTitle(`📌 ${meetingTitle}`.slice(0, 256))
      .setDescription(lines.join('\n\n').slice(0, 3800))
      .setFooter({ text: `Сервер: ${guildName}`.slice(0, 150) })
      .setTimestamp();

    try {
      const user = await client.users.fetch(userId);
      await user.send({ embeds: [dmEmbed] });
      sentCount += 1;
    } catch (error: unknown) {
      if (error instanceof DiscordAPIError && error.code === 50007) {
        console.warn(`[dm] У користувача ${userId} закриті особисті повідомлення (50007).`);
      } else {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[dm] Помилка надсилання DM користувачу ${userId}: ${message}`);
      }
      fallbackUsers.push({ userId, items: userItems });
    }
  }

  return { sentCount, fallbackUsers };
}

export function buildCreatedCardDmFallbackEmbed(
  failedUsers: ReadonlyArray<{ userId: string; items: CreatedCardDmItem[] }>,
  meetingTitle: string,
): EmbedBuilder {
  const lines = failedUsers.map((entry) => {
    const tasksList = entry.items
      .map((item) => {
        const linkPart = item.cardUrl ? ` — [картка](${item.cardUrl})` : '';
        return `  • ${item.title} *(до ${formatDueText(item.due)})*${linkPart}`;
      })
      .join('\n');
    return `<@${entry.userId}>:\n${tasksList}`;
  });

  return new EmbedBuilder()
    .setColor(KNESS_COLORS.SOLAR_AMBER)
    .setTitle(`⚠️ Задачі з «${meetingTitle}» (DM закриті)`.slice(0, 256))
    .setDescription(
      `Не вдалося надіслати особисті повідомлення (закритий доступ до DM):\n\n${lines.join('\n\n')}`.slice(
        0,
        3800,
      ),
    )
    .setTimestamp();
}

export { buildDmFallbackEmbed };
