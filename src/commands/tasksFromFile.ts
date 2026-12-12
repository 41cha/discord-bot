import fs from 'node:fs/promises';
import path from 'node:path';
import {
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { runAgent } from '../agent/runAgent.js';
import { loadTeam } from '../agent/team.js';
import type { SlashCommand } from './index.js';

const FIXTURES_DIR = path.resolve(process.cwd(), 'fixtures');
const SAFE_FIXTURE_NAME_REGEX = /^followup-\d+\.txt$/;

export const tasksFromFileCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('tasks-from-file')
    .setDescription('Запустити агента задач на тестовому файлі fixtures/followup-N.txt')
    .addStringOption((option) =>
      option
        .setName('file')
        .setDescription('Назва файлу фікстури (за замовчуванням followup-1.txt)')
        .setRequired(false)
        .addChoices(
          { name: 'followup-1.txt (простий)', value: 'followup-1.txt' },
          { name: 'followup-2.txt (без дедлайну)', value: 'followup-2.txt' },
          { name: 'followup-3.txt (двоє відповідальних і розмиті дати)', value: 'followup-3.txt' },
        ),
    ),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const channel = interaction.channel;
    if (!channel || !channel.isSendable()) {
      await interaction.reply({
        content: 'Неможливо надіслати повідомлення у поточний канал.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const fileName = (interaction.options.getString('file') ?? 'followup-1.txt').trim();
    if (!SAFE_FIXTURE_NAME_REGEX.test(fileName)) {
      await interaction.reply({
        content: 'Некоректна назва файлу. Очікується формат `followup-N.txt`.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const filePath = path.join(FIXTURES_DIR, fileName);
    let followUpText: string;
    try {
      followUpText = await fs.readFile(filePath, 'utf8');
    } catch {
      await interaction.editReply(`Файл \`fixtures/${fileName}\` не знайдено.`);
      return;
    }

    let participants: string[] = [];
    try {
      participants = loadTeam().map((member) => member.name);
    } catch {
      participants = [];
    }

    if (participants.length === 0 && interaction.guild) {
      const members = await interaction.guild.members.fetch().catch(() => null);
      if (members) {
        participants = Array.from(members.values())
          .filter((m) => !m.user.bot)
          .map((m) => m.displayName);
      }
    }

    const result = await runAgent(followUpText, participants, channel, {
      guild: interaction.guild ?? undefined,
    });

    await interaction.editReply(
      `Готово (\`fixtures/${fileName}\`): знайдено задач — ${result.tasksCount}, створено карток у Trello — ${result.createdCount}, помилок — ${result.failedCount}.`,
    );
  },
};
