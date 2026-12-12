import {
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { finalizeMeetingRecording } from '../services/meetingPipeline.js';
import { getActiveSession } from '../services/storage/sessionStore.js';
import { KNESS_COLORS } from '../utils/discordFormatter.js';
import type { SlashCommand } from './index.js';

export const stopCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('stop')
    .setDescription('Зупинити запис, сформувати follow-up і підготувати задачі для Trello'),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guild || !interaction.channel || !interaction.channel.isSendable()) {
      await interaction.reply({
        content: 'Команду `/stop` можна запускати лише у текстовому каналі сервера.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const session = getActiveSession(interaction.guild.id);
    if (!session) {
      await interaction.reply({
        content: 'Зараз на цьому сервері немає активного запису.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    const processingEmbed = new EmbedBuilder()
      .setColor(KNESS_COLORS.SOLAR_AMBER)
      .setTitle('⚙️ Обробка аудіо та аналіз через Gemini AI...')
      .setDescription('Збираю репліки спікерів, формую follow-up, DM та чернетку задач...')
      .setTimestamp();
    await interaction.editReply({ embeds: [processingEmbed] });

    const result = await finalizeMeetingRecording(
      interaction.client,
      session,
      interaction.channel,
      interaction.guild.name,
      interaction.guild,
    );

    if (!result.hasSpeech) {
      await interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(KNESS_COLORS.SOLAR_AMBER)
            .setTitle('⏹️ Запис завершено')
            .setDescription('Не зафіксовано достатньо мовлення для формування follow-up.')
            .setTimestamp(),
        ],
      });
      return;
    }

    const doneEmbed = new EmbedBuilder()
      .setColor(KNESS_COLORS.ENERGY_GREEN)
      .setTitle('✅ Зустріч успішно опрацьовано!')
      .setDescription(
        result.tasksCount > 0
          ? `Follow-up опубліковано в каналі. Чернетку задач (${result.tasksCount}) надіслано нижче — після підтвердження картки створяться в Trello, а учасники отримають DM із посиланнями.`
          : 'Follow-up опубліковано в каналі. Нових задач для Trello не знайдено.',
      )
      .setTimestamp();

    await interaction.editReply({ embeds: [doneEmbed] });
  },
};
