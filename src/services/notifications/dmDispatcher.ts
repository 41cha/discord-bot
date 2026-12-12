import { DiscordAPIError, EmbedBuilder, type Client } from 'discord.js';
import type { FollowUpActionItem, FollowUpResult } from '../../types/meeting.js';
import { KNESS_COLORS, buildDmFallbackEmbed } from '../../utils/discordFormatter.js';

export interface DmDispatchSummary {
  sentCount: number;
  fallbackUsers: Array<{ userId: string; items: FollowUpActionItem[] }>;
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

export { buildDmFallbackEmbed };
