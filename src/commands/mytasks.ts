import {
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { formatHumanDate } from '../agent/runAgent.js';
import { findTeamMemberByDiscordId, loadTeam, type TeamMember } from '../agent/team.js';
import { config } from '../config.js';
import { getOpenListCards } from '../trello/client.js';
import { KNESS_COLORS } from '../utils/discordFormatter.js';
import type { SlashCommand } from './index.js';

const MAX_DESCRIPTION_LENGTH = 3800;

function formatDueDate(due: string | null): string {
  if (!due) {
    return 'не визначено';
  }
  const isoDateMatch = due.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoDateMatch?.[1]) {
    return formatHumanDate(isoDateMatch[1]);
  }
  return due;
}

function buildCardsDescription(
  cards: ReadonlyArray<{ name: string; shortUrl: string; due: string | null }>,
): string {
  let description = '';
  let omittedCount = 0;

  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i];
    if (!card) {
      continue;
    }
    const line = `${i + 1}. **[${card.name}](${card.shortUrl})**\nДедлайн: ${formatDueDate(card.due)}`;
    const candidate = description ? `${description}\n\n${line}` : line;
    if (candidate.length > MAX_DESCRIPTION_LENGTH) {
      omittedCount = cards.length - i;
      break;
    }
    description = candidate;
  }

  if (omittedCount > 0) {
    description = `${description}\n\n…і ще ${omittedCount} карток не вмістилися в ліміт повідомлення.`;
  }

  return description;
}

export const mytasksCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('mytasks')
    .setDescription('Показати мої відкриті картки зі списку Trello'),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    let team: TeamMember[];
    try {
      team = loadTeam();
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      await interaction.editReply(`Не вдалося прочитати таблицю команди: ${msg}`);
      return;
    }

    const member = findTeamMemberByDiscordId(interaction.user.id, team);
    if (!member || !member.trelloMemberId) {
      await interaction.editReply(
        'Твій Discord ID не привʼязаний до `trelloMemberId` у `team.json`. Додай свій запис у `team.json`, щоб переглядати картки.',
      );
      return;
    }

    const cards = await getOpenListCards(config.TRELLO_LIST_ID);
    const myCards = cards.filter((card) => card.idMembers.includes(member.trelloMemberId));

    if (myCards.length === 0) {
      const emptyEmbed = new EmbedBuilder()
        .setColor(KNESS_COLORS.ENERGY_GREEN)
        .setTitle('📋 Мої відкриті задачі в Trello · 0')
        .setDescription('У тебе зараз немає відкритих карток у цьому списку Trello.')
        .setTimestamp();

      await interaction.editReply({ embeds: [emptyEmbed] });
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(KNESS_COLORS.ENERGY_GREEN)
      .setTitle(`📋 Мої відкриті задачі в Trello · ${myCards.length}`)
      .setDescription(buildCardsDescription(myCards))
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  },
};
