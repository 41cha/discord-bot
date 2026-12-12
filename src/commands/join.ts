import {
  GuildMember,
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { joinVoice } from '../services/audio/voiceManager.js';
import type { SlashCommand } from './index.js';

export const joinCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('join')
    .setDescription('Підключити бота до вашого поточного голосового каналу'),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const member = interaction.member;
    if (!(member instanceof GuildMember) || !member.voice.channel) {
      await interaction.reply({
        content: 'Спочатку зайдіть у голосовий канал!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const voiceChannel = member.voice.channel;
    await interaction.deferReply();

    await joinVoice(voiceChannel);
    await interaction.editReply(
      `🎙️ Підключився до голосового каналу **${voiceChannel.name}**. Запускайте \`/record\`, коли будете готові почати запис.`,
    );
  },
};
