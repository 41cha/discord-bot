import {
  ActionRowBuilder,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import {
  config,
  maskSecret,
  updateRuntimeConfig,
  type ConfigUpdateInput,
} from '../config.js';
import { KNESS_COLORS } from '../utils/discordFormatter.js';
import type { SlashCommand } from './index.js';

const MODAL_AI_ID = 'config_modal_ai';
const MODAL_TRELLO_ID = 'config_modal_trello';
const MODAL_SERVER_ID = 'config_modal_server';

export const CONFIG_MODAL_IDS = new Set([MODAL_AI_ID, MODAL_TRELLO_ID, MODAL_SERVER_ID]);

function buildAiModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(MODAL_AI_ID)
    .setTitle('Налаштування AI (Gemini)')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('GEMINI_API_KEY')
          .setLabel('GEMINI_API_KEY (порожнє = не змінювати)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setPlaceholder('AIza...'),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('GEMINI_MODEL')
          .setLabel('GEMINI_MODEL (поточна модель)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setValue(config.GEMINI_MODEL)
          .setPlaceholder('gemini-3.5-flash-lite'),
      ),
    );
}

function buildTrelloModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(MODAL_TRELLO_ID)
    .setTitle('Налаштування Trello API')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('TRELLO_KEY')
          .setLabel('TRELLO_KEY (порожнє = не змінювати)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setPlaceholder('Ключ API Trello'),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('TRELLO_TOKEN')
          .setLabel('TRELLO_TOKEN (порожнє = не змінювати)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setPlaceholder('Токен Trello'),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('TRELLO_LIST_ID')
          .setLabel('TRELLO_LIST_ID (список задач)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setValue(config.TRELLO_LIST_ID)
          .setPlaceholder('24-символьний ID списку'),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('TRELLO_DONE_LIST_ID')
          .setLabel('TRELLO_DONE_LIST_ID (опційно, список Готово)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setValue(config.TRELLO_DONE_LIST_ID)
          .setPlaceholder('Порожнє або "-" для автопошуку'),
      ),
    );
}

function buildServerModal(): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(MODAL_SERVER_ID)
    .setTitle('Налаштування Discord сервера')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('GUILD_ID')
          .setLabel('GUILD_ID (ID сервера Discord)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setValue(config.GUILD_ID),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('NOTIFY_CHANNEL_ID')
          .setLabel('NOTIFY_CHANNEL_ID (канал для сповіщень)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setValue(config.NOTIFY_CHANNEL_ID)
          .setPlaceholder('ID каналу або "-" щоб очистити'),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('DISCORD_TOKEN')
          .setLabel('DISCORD_TOKEN (порожнє = не змінювати)')
          .setStyle(TextInputStyle.Short)
          .setRequired(false)
          .setPlaceholder('Потребує перезапуску бота'),
      ),
    );
}

export const configCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('config')
    .setDescription('Переглянути або змінити API-ключі та налаштування бота (для адміністраторів)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub.setName('view').setDescription('Показати поточну конфігурацію (ключі замасковані)'),
    )
    .addSubcommand((sub) =>
      sub.setName('ai').setDescription('Змінити налаштування Gemini AI (ключ, модель)'),
    )
    .addSubcommand((sub) =>
      sub.setName('trello').setDescription('Змінити налаштування Trello API (ключ, токен, списки)'),
    )
    .addSubcommand((sub) =>
      sub.setName('server').setDescription('Змінити налаштування Discord сервера (GUILD_ID, канал, токен)'),
    ),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({
        content: 'Змінювати конфігурацію можуть лише адміністратори сервера (`Manage Server`).',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'view') {
      const embed = new EmbedBuilder()
        .setColor(KNESS_COLORS.TECH_NAVY)
        .setTitle('⚙️ Поточна конфігурація бота')
        .addFields(
          {
            name: '🤖 AI (Gemini)',
            value: `• \`GEMINI_MODEL\`: \`${config.GEMINI_MODEL}\`\n• \`GEMINI_API_KEY\`: \`${maskSecret(config.GEMINI_API_KEY)}\``,
          },
          {
            name: '📋 Trello API',
            value: [
              `• \`TRELLO_KEY\`: \`${maskSecret(config.TRELLO_KEY)}\``,
              `• \`TRELLO_TOKEN\`: \`${maskSecret(config.TRELLO_TOKEN)}\``,
              `• \`TRELLO_LIST_ID\`: \`${config.TRELLO_LIST_ID}\``,
              `• \`TRELLO_DONE_LIST_ID\`: \`${config.TRELLO_DONE_LIST_ID || '(автопошук)'}\``,
            ].join('\n'),
          },
          {
            name: '🌐 Сервер Discord',
            value: [
              `• \`GUILD_ID\`: \`${config.GUILD_ID}\``,
              `• \`NOTIFY_CHANNEL_ID\`: \`${config.NOTIFY_CHANNEL_ID || '(не задано)'}\``,
              `• \`DISCORD_TOKEN\`: \`${maskSecret(config.DISCORD_TOKEN)}\``,
            ].join('\n'),
          },
        )
        .setFooter({ text: 'Для зміни використовуйте /config ai, /config trello або /config server' })
        .setTimestamp();

      await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
      return;
    }

    if (subcommand === 'ai') {
      await interaction.showModal(buildAiModal());
      return;
    }

    if (subcommand === 'trello') {
      await interaction.showModal(buildTrelloModal());
      return;
    }

    if (subcommand === 'server') {
      await interaction.showModal(buildServerModal());
    }
  },
};

function readNonEmptyField(interaction: ModalSubmitInteraction, fieldId: string): string | undefined {
  const val = interaction.fields.getTextInputValue(fieldId).trim();
  return val.length > 0 ? val : undefined;
}

function readOptionalClearableField(
  interaction: ModalSubmitInteraction,
  fieldId: string,
): string | undefined {
  const val = interaction.fields.getTextInputValue(fieldId).trim();
  if (val === '-') {
    return '';
  }
  return val.length > 0 ? val : undefined;
}

export async function handleConfigModalSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({
      content: 'Недостатньо прав для зміни конфігурації.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const updates: ConfigUpdateInput = {};

  if (interaction.customId === MODAL_AI_ID) {
    updates.GEMINI_API_KEY = readNonEmptyField(interaction, 'GEMINI_API_KEY');
    updates.GEMINI_MODEL = readNonEmptyField(interaction, 'GEMINI_MODEL');
  } else if (interaction.customId === MODAL_TRELLO_ID) {
    updates.TRELLO_KEY = readNonEmptyField(interaction, 'TRELLO_KEY');
    updates.TRELLO_TOKEN = readNonEmptyField(interaction, 'TRELLO_TOKEN');
    updates.TRELLO_LIST_ID = readNonEmptyField(interaction, 'TRELLO_LIST_ID');
    updates.TRELLO_DONE_LIST_ID = readOptionalClearableField(interaction, 'TRELLO_DONE_LIST_ID');
  } else if (interaction.customId === MODAL_SERVER_ID) {
    updates.GUILD_ID = readNonEmptyField(interaction, 'GUILD_ID');
    updates.NOTIFY_CHANNEL_ID = readOptionalClearableField(interaction, 'NOTIFY_CHANNEL_ID');
    updates.DISCORD_TOKEN = readNonEmptyField(interaction, 'DISCORD_TOKEN');
  }

  const result = await updateRuntimeConfig(updates);

  if (result.updatedKeys.length === 0) {
    await interaction.editReply('Змін не внесено (усі поля були порожніми).');
    return;
  }

  const restartNote = result.requiresRestart
    ? '\n⚠️ Змінено `DISCORD_TOKEN` або `CLIENT_ID` — для їх застосування перезапустіть бота.'
    : '\n✅ Нові налаштування вже активні й збережені у `.env`.';

  await interaction.editReply(
    `Оновлено параметри: ${result.updatedKeys.map((k) => `\`${k}\``).join(', ')}.${restartNote}`,
  );
}
