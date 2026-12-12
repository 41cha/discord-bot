import {
  VoiceConnectionStatus,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
  type VoiceConnection,
} from '@discordjs/voice';
import type { VoiceBasedChannel } from 'discord.js';

const READY_TIMEOUT_MS = 15_000;
const RECONNECT_GRACE_MS = 5_000;

export async function joinVoice(
  voiceChannel: VoiceBasedChannel,
  onUnexpectedDisconnect?: (guildId: string) => Promise<void> | void,
): Promise<VoiceConnection> {
  const existing = getVoiceConnection(voiceChannel.guild.id);
  if (
    existing &&
    existing.joinConfig.channelId === voiceChannel.id &&
    existing.state.status !== VoiceConnectionStatus.Destroyed
  ) {
    if (existing.state.status !== VoiceConnectionStatus.Ready) {
      await entersState(existing, VoiceConnectionStatus.Ready, READY_TIMEOUT_MS);
    }
    return existing;
  }

  if (existing && existing.state.status !== VoiceConnectionStatus.Destroyed) {
    existing.destroy();
  }

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: voiceChannel.guild.id,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
    selfDeaf: false,
    selfMute: true,
  });

  connection.on('error', (error: Error) => {
    console.warn(`[voice] Помилка VoiceConnection (${voiceChannel.guild.id}): ${error.message}`);
  });

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, RECONNECT_GRACE_MS),
        entersState(connection, VoiceConnectionStatus.Connecting, RECONNECT_GRACE_MS),
      ]);
    } catch {
      if (onUnexpectedDisconnect) {
        await Promise.resolve(onUnexpectedDisconnect(voiceChannel.guild.id)).catch(() => undefined);
      }
      if (connection.state.status !== VoiceConnectionStatus.Destroyed) {
        connection.destroy();
      }
    }
  });

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, READY_TIMEOUT_MS);
  } catch (error: unknown) {
    if (connection.state.status !== VoiceConnectionStatus.Destroyed) {
      connection.destroy();
    }
    throw error;
  }
  return connection;
}

export function getActiveVoiceConnection(guildId: string): VoiceConnection | undefined {
  const connection = getVoiceConnection(guildId);
  if (!connection || connection.state.status === VoiceConnectionStatus.Destroyed) {
    return undefined;
  }
  return connection;
}

export function leaveVoice(guildId: string): void {
  const connection = getVoiceConnection(guildId);
  if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) {
    connection.destroy();
  }
}
