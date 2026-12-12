import path from 'node:path';
import {
  EmbedBuilder,
  GuildMember,
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { config } from '../config.js';
import { AudioRecorder } from '../services/audio/audioRecorder.js';
import { getActiveVoiceConnection, joinVoice } from '../services/audio/voiceManager.js';
import { finalizeMeetingRecording } from '../services/meetingPipeline.js';
import {
  getActiveSession,
  setActiveSession,
} from '../services/storage/sessionStore.js';
import { KNESS_COLORS } from '../utils/discordFormatter.js';
import type { SlashCommand } from './index.js';

export const recordCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('record')
    .setDescription('Почати запис аудіо зустрічі у голосовому каналі'),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guild || !interaction.channel || !interaction.channel.isSendable()) {
      await interaction.reply({
        content: 'Команду `/record` можна запускати лише у текстовому каналі сервера.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const guild = interaction.guild;
    const textChannel = interaction.channel;

    if (getActiveSession(guild.id)) {
      await interaction.reply({
        content: 'На цьому сервері вже триває активний запис зустрічі. Спочатку виконайте `/stop`.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const member = interaction.member;
    const voiceChannel = member instanceof GuildMember ? member.voice.channel : null;
    if (!voiceChannel) {
      await interaction.reply({
        content: 'Спочатку зайдіть у голосовий канал!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    const connection =
      getActiveVoiceConnection(guild.id) ??
      (await joinVoice(voiceChannel, async (disconnectedGuildId) => {
        const active = getActiveSession(disconnectedGuildId);
        if (active) {
          await textChannel
            .send('⚠️ Голосове зʼєднання перервано — фіналізую записане аудіо...')
            .catch(() => undefined);
          await finalizeMeetingRecording(
            interaction.client,
            active,
            textChannel,
            guild.name,
            guild,
          ).catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            console.error(`[record] Помилка фіналізації при розриві: ${msg}`);
          });
        }
      }));

    const meetingId = `mtg_${Date.now()}`;
    const sessionDir = path.resolve(process.cwd(), config.RECORDINGS_DIR, meetingId);
    const recorder = new AudioRecorder(connection, voiceChannel, sessionDir);
    recorder.start();

    const maxDurationMs = config.MAX_MEETING_MINUTES * 60 * 1000;
    const maxDurationTimer = setTimeout(() => {
      const current = getActiveSession(guild.id);
      if (current && current.meetingId === meetingId) {
        textChannel
          .send(`⏱️ Досягнуто ліміт тривалості запису (${config.MAX_MEETING_MINUTES} хв) — автоматично зупиняю запис...`)
          .catch(() => undefined);
        finalizeMeetingRecording(interaction.client, current, textChannel, guild.name, guild).catch(
          (err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            console.error(`[record] Помилка автозупинки: ${msg}`);
          },
        );
      }
    }, maxDurationMs);

    const startedAt = new Date();
    setActiveSession({
      meetingId,
      guildId: guild.id,
      textChannelId: textChannel.id,
      voiceChannelId: voiceChannel.id,
      startedByUserId: interaction.user.id,
      startedAt: startedAt.toISOString(),
      sessionDir,
      recorder,
      maxDurationTimer,
    });

    const unixStart = Math.floor(startedAt.getTime() / 1000);
    const recordingEmbed = new EmbedBuilder()
      .setColor(KNESS_COLORS.SOLAR_AMBER)
      .setTitle('🔴 Йде запис зустрічі...')
      .setDescription(
        [
          `🎙️ **Канал:** ${voiceChannel.name}`,
          `👤 **Організатор:** <@${interaction.user.id}>`,
          `⏱️ **Початок:** <t:${unixStart}:R>`,
          '',
          'Для завершення та формування підсумку виконайте `/stop`.',
        ].join('\n'),
      )
      .setTimestamp();

    await interaction.editReply({ embeds: [recordingEmbed] });
  },
};
