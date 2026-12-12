import {
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { runDailyTrelloCheck } from '../services/trello/trelloWatcher.js';
import type { SlashCommand } from './index.js';

export const trelloDigestCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('trello-digest')
    .setDescription('Перевірити дедлайни та стани задач на дошці Trello прямо зараз'),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const fallbackChannel =
      interaction.channel && interaction.channel.isSendable() ? interaction.channel : undefined;

    const summary = await runDailyTrelloCheck(interaction.client, {
      fallbackChannel,
      guild: interaction.guild ?? undefined,
    });

    await interaction.editReply(
      [
        `Перевірено відкритих карток на дошці: **${summary.checkedCardsCount}**`,
        `• Нагадувань у DM за 1 день до дедлайну: **${summary.upcomingDmCount}**`,
        `• Прострочених задач (DM + загальний чат): **${summary.overdueCount}**`,
        `• Нових виконаних задач (загальний чат): **${summary.completedCount}**`,
      ].join('\n'),
    );
  },
};
