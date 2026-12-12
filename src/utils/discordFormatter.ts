import { EmbedBuilder } from 'discord.js';
import type { RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';
import type { FollowUpActionItem, FollowUpResult } from '../types/meeting.js';

export const KNESS_COLORS = {
  ENERGY_GREEN: 0x00a859,
  TECH_NAVY: 0x0f172a,
  SOLAR_AMBER: 0xf59e0b,
  LIVE_RED: 0xef4444,
} as const;

const MAX_TITLE = 256;
const MAX_DESCRIPTION = 3800;
const MAX_FIELD_VALUE = 1000;

function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 3)}...`;
}

function chunkLines(lines: readonly string[], maxChunkLength: number): string[] {
  const chunks: string[] = [];
  let current = '';

  for (const line of lines) {
    const safeLine = truncate(line, maxChunkLength);
    const candidate = current ? `${current}\n${safeLine}` : safeLine;
    if (candidate.length > maxChunkLength) {
      if (current) {
        chunks.push(current);
      }
      current = safeLine;
    } else {
      current = candidate;
    }
  }

  if (current) {
    chunks.push(current);
  }

  return chunks;
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return mins > 0 ? `${mins} хв ${secs} сек` : `${secs} сек`;
}

function priorityBadge(priority: FollowUpActionItem['priority']): string {
  switch (priority) {
    case 'high':
      return '🟠 [HIGH]';
    case 'medium':
      return '🟢 [MED]';
    case 'low':
      return '⚪ [LOW]';
  }
}

export function buildFollowUpEmbeds(
  followUp: FollowUpResult,
  meta: { startedAt: Date; durationSeconds: number; participantsCount: number },
): EmbedBuilder[] {
  const dateLabel = new Intl.DateTimeFormat('uk-UA').format(meta.startedAt);
  const headerMeta = `🗓️ ${dateLabel}  •  ⏱️ ${formatDuration(meta.durationSeconds)}  •  👥 Учасників: ${meta.participantsCount}`;
  const description = truncate(`${headerMeta}\n\n**📌 Головне**\n${followUp.summary}`, MAX_DESCRIPTION);

  const embed = new EmbedBuilder()
    .setColor(KNESS_COLORS.ENERGY_GREEN)
    .setAuthor({ name: 'KNESS Meeting Assistant' })
    .setTitle(truncate(`⚡ Підсумки зустрічі: ${followUp.meeting_title}`, MAX_TITLE))
    .setDescription(description)
    .setFooter({ text: 'Powered by Gemini AI · KNESS Meeting Assistant' })
    .setTimestamp();

  if (followUp.decisions.length > 0) {
    const decisionLines = followUp.decisions.map((d) => `• ${d}`);
    const decisionChunks = chunkLines(decisionLines, MAX_FIELD_VALUE);
    decisionChunks.forEach((chunk, idx) => {
      const name =
        decisionChunks.length > 1
          ? `✅ Прийняті рішення (${idx + 1}/${decisionChunks.length})`
          : '✅ Прийняті рішення';
      embed.addFields({ name, value: chunk });
    });
  }

  if (followUp.action_items.length > 0) {
    const itemLines = followUp.action_items.map((item) => {
      const who = item.assignee_id ? `<@${item.assignee_id}>` : item.assignee_name || 'не визначено';
      const due = item.deadline || 'не визначено';
      return `${priorityBadge(item.priority)} ${who} — ${item.task} *(до ${due})*`;
    });
    const itemChunks = chunkLines(itemLines, MAX_FIELD_VALUE);
    itemChunks.forEach((chunk, idx) => {
      const name =
        itemChunks.length > 1
          ? `📋 План дій (${idx + 1}/${itemChunks.length})`
          : '📋 План дій';
      embed.addFields({ name, value: chunk });
    });
  }

  if (followUp.open_questions.length > 0) {
    const questionLines = followUp.open_questions.map((q) => `• ${q}`);
    const questionChunks = chunkLines(questionLines, MAX_FIELD_VALUE);
    questionChunks.forEach((chunk, idx) => {
      const name =
        questionChunks.length > 1
          ? `❓ Відкриті питання (${idx + 1}/${questionChunks.length})`
          : '❓ Відкриті питання';
      embed.addFields({ name, value: chunk });
    });
  }

  return [embed];
}

export function buildDmFallbackEmbed(
  failedUsers: ReadonlyArray<{ userId: string; items: FollowUpActionItem[] }>,
  meetingTitle: string,
): EmbedBuilder {
  const lines = failedUsers.map((entry) => {
    const tasksList = entry.items
      .map((item) => `  • ${item.task} *(до ${item.deadline || 'не визначено'})*`)
      .join('\n');
    return `<@${entry.userId}>:\n${tasksList}`;
  });

  return new EmbedBuilder()
    .setColor(KNESS_COLORS.SOLAR_AMBER)
    .setTitle(truncate(`⚠️ Задачі з «${meetingTitle}» (DM закриті)`, MAX_TITLE))
    .setDescription(
      truncate(
        `Не вдалося надіслати особисті повідомлення (закритий доступ до DM):\n\n${lines.join('\n\n')}`,
        MAX_DESCRIPTION,
      ),
    )
    .setTimestamp();
}

export function buildWelcomeEmbed(
  commandDefinitions: readonly RESTPostAPIChatInputApplicationCommandsJSONBody[],
): EmbedBuilder {
  const commandLines = commandDefinitions.map(
    (cmd) => `\`/${cmd.name}\` — ${cmd.description}`,
  );
  const chunks = chunkLines(commandLines, MAX_FIELD_VALUE);

  const embed = new EmbedBuilder()
    .setColor(KNESS_COLORS.ENERGY_GREEN)
    .setTitle(truncate('👋 Вітаю! Я — KNESS Meeting Assistant', MAX_TITLE))
    .setDescription(
      truncate(
        'Я допомагаю автоматизувати робочі зустрічі в голосових каналах: записую аудіо, формую структуроване резюме (follow-up) та виділяю задачі для команди за допомогою Gemini AI.',
        MAX_DESCRIPTION,
      ),
    )
    .setFooter({ text: 'Порада: зайдіть у голосовий канал і використайте /join або /record' })
    .setTimestamp();

  chunks.forEach((chunk, index) => {
    embed.addFields({
      name: index === 0 ? '📋 Доступні команди' : '📋 Доступні команди (продовження)',
      value: chunk,
    });
  });

  return embed;
}
