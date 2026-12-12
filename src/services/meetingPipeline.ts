import path from 'node:path';
import { AttachmentBuilder, EmbedBuilder, type Client, type SendableChannels } from 'discord.js';
import { runAgent } from '../agent/runAgent.js';
import { analyzeMeetingAudio, formatFollowUpText } from './ai/meetingAnalyzer.js';
import { buildConcatenatedMeetingWav, cleanupFiles } from './audio/audioUtils.js';
import { buildDmFallbackEmbed, dispatchActionItemDms } from './notifications/dmDispatcher.js';
import {
  removeActiveSession,
  saveCompletedMeeting,
  type ActiveRecordingSession,
} from './storage/sessionStore.js';
import { KNESS_COLORS, buildFollowUpEmbeds } from '../utils/discordFormatter.js';

const MIN_TOTAL_SPEECH_MS = 1500;

export interface FinalizeMeetingResult {
  hasSpeech: boolean;
  tasksCount: number;
  dmSentCount: number;
}

export async function finalizeMeetingRecording(
  client: Client,
  session: ActiveRecordingSession,
  channel: SendableChannels,
  guildName: string,
): Promise<FinalizeMeetingResult> {
  removeActiveSession(session.guildId);

  const stopResult = await session.recorder.stop();
  const wavPath = path.join(session.sessionDir, `${session.meetingId}.wav`);

  try {
    const totalSpeechMs = stopResult.utterances.reduce((sum, u) => sum + u.durationMs, 0);
    if (stopResult.utterances.length === 0 || totalSpeechMs < MIN_TOTAL_SPEECH_MS) {
      const emptyEmbed = new EmbedBuilder()
        .setColor(KNESS_COLORS.SOLAR_AMBER)
        .setTitle('⏹️ Запис зупинено')
        .setDescription('Не зафіксовано достатньо мовлення для аналізу.')
        .setTimestamp();
      await channel.send({ embeds: [emptyEmbed] });

      return { hasSpeech: false, tasksCount: 0, dmSentCount: 0 };
    }

    const { manifest } = await buildConcatenatedMeetingWav(
      stopResult.utterances,
      stopResult.participants,
      wavPath,
    );

    const startedDate = new Date(session.startedAt);
    const endedDate = new Date();
    const durationSeconds = Math.max(
      1,
      Math.round((endedDate.getTime() - startedDate.getTime()) / 1000),
    );

    const followUp = await analyzeMeetingAudio(
      wavPath,
      manifest,
      stopResult.participants,
      startedDate,
    );

    await saveCompletedMeeting({
      meetingId: session.meetingId,
      guildId: session.guildId,
      textChannelId: session.textChannelId,
      voiceChannelId: session.voiceChannelId,
      startedByUserId: session.startedByUserId,
      startedAt: session.startedAt,
      endedAt: endedDate.toISOString(),
      durationSeconds,
      participants: stopResult.participants,
      followUp,
    });

    // 1. Публікуємо наявний follow-up у канал (із файлом транскрипту .txt, якщо він непорожній)
    const followUpEmbeds = buildFollowUpEmbeds(followUp, {
      startedAt: startedDate,
      durationSeconds,
      participantsCount: stopResult.participants.length,
    });
    const transcriptText = followUp.transcript?.trim() ?? '';
    const files = transcriptText
      ? [
          new AttachmentBuilder(Buffer.from(transcriptText, 'utf8'), {
            name: `transcript-${session.meetingId}.txt`,
          }),
        ]
      : [];
    await channel.send({ embeds: followUpEmbeds, files });

    // 2. Розсилаємо персональні DM (із fallback у канал при 50007)
    const dmSummary = await dispatchActionItemDms(client, followUp, guildName);
    if (dmSummary.fallbackUsers.length > 0) {
      const fallbackEmbed = buildDmFallbackEmbed(
        dmSummary.fallbackUsers,
        followUp.meeting_title,
      );
      await channel.send({ embeds: [fallbackEmbed] });
    }

    // 3. Запускаємо агента задач із чернеткою й підтвердженням (кнопки Підтвердити / Скасувати)
    const followUpText = formatFollowUpText(followUp);
    const participantNames = stopResult.participants.map((p) => p.displayName);
    const agentResult = await runAgent(followUpText, participantNames, channel, {
      confirm: {
        initiatorUserId: session.startedByUserId,
      },
    });

    return {
      hasSpeech: true,
      tasksCount: agentResult.tasksCount,
      dmSentCount: dmSummary.sentCount,
    };
  } finally {
    await cleanupFiles([...stopResult.rawPaths, wavPath], session.sessionDir);
  }
}
