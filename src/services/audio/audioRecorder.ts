import fs from 'node:fs';
import path from 'node:path';
import { EndBehaviorType, type VoiceConnection } from '@discordjs/voice';
import type { VoiceBasedChannel } from 'discord.js';
import prism from 'prism-media';
import type { ParticipantMeta, UtteranceSegment } from '../../types/meeting.js';

const PCM_SAMPLE_RATE = 48_000;
const PCM_CHANNELS = 2;
const OPUS_FRAME_SIZE = 960;
const MIN_UTTERANCE_BYTES = PCM_SAMPLE_RATE * PCM_CHANNELS * 2 * 0.5; // 0.5 секунди
const SILENCE_END_DURATION_MS = 1000;

export interface RecordingStopResult {
  utterances: UtteranceSegment[];
  participants: ParticipantMeta[];
  rawPaths: string[];
}

export class AudioRecorder {
  private readonly connection: VoiceConnection;
  private readonly voiceChannel: VoiceBasedChannel;
  private readonly outputDir: string;
  private readonly meetingStartTime: number;
  private readonly utterances: UtteranceSegment[] = [];
  private readonly participants = new Map<string, ParticipantMeta>();
  private readonly rawPaths: string[] = [];
  private readonly activeSpeakers = new Set<string>();
  private readonly pendingWriteCloses = new Set<Promise<void>>();
  private readonly activeCleanups = new Set<() => void>();

  private sequence = 0;
  private isStopped = false;
  private speakingListener?: (userId: string) => void;

  constructor(
    connection: VoiceConnection,
    voiceChannel: VoiceBasedChannel,
    outputDir: string,
  ) {
    this.connection = connection;
    this.voiceChannel = voiceChannel;
    this.outputDir = outputDir;
    this.meetingStartTime = Date.now();
  }

  public start(): void {
    fs.mkdirSync(this.outputDir, { recursive: true });

    for (const member of this.voiceChannel.members.values()) {
      if (!member.user.bot) {
        this.participants.set(member.id, {
          userId: member.id,
          username: member.user.username,
          displayName: member.displayName,
        });
      }
    }

    const onStart = (userId: string): void => {
      if (this.isStopped) {
        return;
      }

      const receiver = this.connection.receiver;
      if (this.activeSpeakers.has(userId) || receiver.subscriptions.has(userId)) {
        return;
      }

      const member = this.voiceChannel.members.get(userId);
      if (member?.user.bot) {
        return;
      }

      const displayName = member?.displayName ?? `User-${userId}`;
      const username = member?.user.username ?? userId;
      if (!this.participants.has(userId)) {
        this.participants.set(userId, { userId, username, displayName });
      }

      this.activeSpeakers.add(userId);
      this.captureUtterance(userId, displayName);
    };

    this.speakingListener = onStart;
    this.connection.receiver.speaking.on('start', onStart);
  }

  private captureUtterance(userId: string, displayName: string): void {
    this.sequence += 1;
    const utteranceId = `utt_${this.sequence}_${userId}`;
    const startOffsetMs = Math.max(0, Date.now() - this.meetingStartTime);
    const rawPcmPath = path.join(this.outputDir, `${this.sequence}_${userId}.pcm`);
    this.rawPaths.push(rawPcmPath);

    const opusStream = this.connection.receiver.subscribe(userId, {
      end: {
        behavior: EndBehaviorType.AfterSilence,
        duration: SILENCE_END_DURATION_MS,
      },
    });

    const decoder = new prism.opus.Decoder({
      rate: PCM_SAMPLE_RATE,
      channels: PCM_CHANNELS,
      frameSize: OPUS_FRAME_SIZE,
    });

    const writeStream = fs.createWriteStream(rawPcmPath);
    let byteCount = 0;
    let closed = false;

    const cleanupStreams = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      this.activeSpeakers.delete(userId);
      if (!opusStream.destroyed) {
        opusStream.destroy();
      }
      if (!decoder.destroyed) {
        decoder.destroy();
      }
      if (!writeStream.closed && !writeStream.destroyed) {
        writeStream.end();
      }
      this.activeCleanups.delete(cleanupStreams);
    };

    this.activeCleanups.add(cleanupStreams);

    opusStream.on('error', (err: Error) => {
      console.warn(`[audio] Помилка opusStream (${userId}): ${err.message}`);
      cleanupStreams();
    });

    decoder.on('error', (err: Error) => {
      console.warn(`[audio] Помилка Opus-декодера (${userId}): ${err.message}`);
      cleanupStreams();
    });

    decoder.on('data', (chunk: Buffer) => {
      byteCount += chunk.length;
    });

    writeStream.on('error', (err: Error) => {
      console.warn(`[audio] Помилка запису PCM (${userId}): ${err.message}`);
      cleanupStreams();
    });

    const closePromise = new Promise<void>((resolve) => {
      writeStream.once('close', () => {
        this.activeSpeakers.delete(userId);
        this.activeCleanups.delete(cleanupStreams);

        const endOffsetMs = Math.max(startOffsetMs, Date.now() - this.meetingStartTime);
        if (byteCount >= MIN_UTTERANCE_BYTES) {
          const durationMs = Math.round((byteCount / (PCM_SAMPLE_RATE * PCM_CHANNELS * 2)) * 1000);
          this.utterances.push({
            id: utteranceId,
            userId,
            displayName,
            rawPcmPath,
            startOffsetMs,
            endOffsetMs,
            durationMs,
          });
        } else {
          fs.promises.rm(rawPcmPath, { force: true }).catch(() => undefined);
        }

        resolve();
      });
    });

    this.pendingWriteCloses.add(closePromise);
    closePromise.finally(() => {
      this.pendingWriteCloses.delete(closePromise);
    });

    opusStream.pipe(decoder).pipe(writeStream);
  }

  public async stop(): Promise<RecordingStopResult> {
    if (!this.isStopped) {
      this.isStopped = true;
      if (this.speakingListener) {
        this.connection.receiver.speaking.off('start', this.speakingListener);
      }

      for (const cleanup of [...this.activeCleanups]) {
        cleanup();
      }
    }

    if (this.pendingWriteCloses.size > 0) {
      await Promise.race([
        Promise.allSettled([...this.pendingWriteCloses]),
        new Promise<void>((resolve) => {
          setTimeout(resolve, 3_000);
        }),
      ]);
    }

    return {
      utterances: [...this.utterances],
      participants: [...this.participants.values()],
      rawPaths: [...this.rawPaths],
    };
  }
}
