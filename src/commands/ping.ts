import { SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import type { SlashCommand } from './index.js';

export const pingCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Перевірити, чи бот онлайн, та показати затримку у мс'),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply();
    const reply = await interaction.fetchReply();

    const roundTripMs = reply.createdTimestamp - interaction.createdTimestamp;
    const wsPingMs = interaction.client.ws.ping;
    const wsText = wsPingMs >= 0 ? `${wsPingMs} мс` : 'н/д';

    await interaction.editReply(
      `pong · Затримка: ${roundTripMs} мс (WebSocket: ${wsText})`,
    );
  },
};
