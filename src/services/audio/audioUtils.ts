import fs from 'node:fs/promises';
import path from 'node:path';
import type { UtteranceSegment } from '../../types/meeting.js';

const OUTPUT_SAMPLE_RATE = 16_000;
const OUTPUT_CHANNELS = 1;
const BITS_PER_SAMPLE = 16;
const SILENCE_GAP_MS = 300;
const SILENCE_GAP_BYTES = Math.floor((OUTPUT_SAMPLE_RATE * SILENCE_GAP_MS) / 1000) * 2;

export function createWavHeader(
  pcmDataLength: number,
  sampleRate: number,
  channels: number,
  bitsPerSample: number = BITS_PER_SAMPLE,
): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmDataLength, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmDataLength, 40);

  return header;
}

/**
 * Конвертує 48kHz stereo s16le PCM у 16kHz mono s16le PCM (зменшення розміру у 6 разів).
 */
export function downsample48kStereoTo16kMono(stereo48k: Buffer): Buffer {
  const bytesPerStereoFrame = 4; // 2 канали * 2 байти (int16)
  const strideFrames = 3; // 48000 / 16000 = 3
  const stepBytes = bytesPerStereoFrame * strideFrames;
  const outputSamples = Math.floor(stereo48k.length / stepBytes);
  const output = Buffer.allocUnsafe(outputSamples * 2);

  for (let i = 0; i < outputSamples; i += 1) {
    const offset = i * stepBytes;
    const left = stereo48k.readInt16LE(offset);
    const right = stereo48k.readInt16LE(offset + 2);
    const mono = Math.trunc((left + right) / 2);
    output.writeInt16LE(mono, i * 2);
  }

  return output;
}

function formatTimestampMmSs(ms: number): string {
  const totalSeconds = Math.max(0, ms) / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = (totalSeconds % 60).toFixed(1).padStart(4, '0');
  return `${String(minutes).padStart(2, '0')}:${seconds}`;
}

export async function buildConcatenatedMeetingWav(
  utterances: readonly UtteranceSegment[],
  participants: ReadonlyArray<{ userId: string; displayName: string }>,
  outputWavPath: string,
): Promise<{ wavPath: string; manifest: string; totalSpeechMs: number }> {
  const sorted = [...utterances].sort((a, b) => a.startOffsetMs - b.startOffsetMs);
  const pcmChunks: Buffer[] = [];
  const timelineLines: string[] = [];
  const silenceGap = Buffer.alloc(SILENCE_GAP_BYTES);

  let currentOutputMs = 0;
  let totalSpeechMs = 0;

  for (let i = 0; i < sorted.length; i += 1) {
    const segment = sorted[i];
    if (!segment) {
      continue;
    }

    const rawPcm = await fs.readFile(segment.rawPcmPath);
    const mono16k = downsample48kStereoTo16kMono(rawPcm);
    if (mono16k.length === 0) {
      continue;
    }

    if (pcmChunks.length > 0) {
      pcmChunks.push(silenceGap);
      currentOutputMs += SILENCE_GAP_MS;
    }

    const segmentDurationMs = Math.round((mono16k.length / 2 / OUTPUT_SAMPLE_RATE) * 1000);
    const startLabel = formatTimestampMmSs(currentOutputMs);
    const endLabel = formatTimestampMmSs(currentOutputMs + segmentDurationMs);

    timelineLines.push(
      `[${startLabel} - ${endLabel}] Говорить: ${segment.displayName} (userId: "${segment.userId}")`,
    );

    pcmChunks.push(mono16k);
    currentOutputMs += segmentDurationMs;
    totalSpeechMs += segmentDurationMs;
  }

  const combinedPcm = Buffer.concat(pcmChunks);
  const wavHeader = createWavHeader(combinedPcm.length, OUTPUT_SAMPLE_RATE, OUTPUT_CHANNELS);
  await fs.mkdir(path.dirname(outputWavPath), { recursive: true });
  await fs.writeFile(outputWavPath, Buffer.concat([wavHeader, combinedPcm]));

  const participantsLines = participants.map(
    (p) => `- userId: "${p.userId}" | Ім'я: "${p.displayName}"`,
  );

  const manifest = [
    'УЧАСНИКИ ЗУСТРІЧІ (Використовуй ЛИШЕ ці userId для assignee_id):',
    participantsLines.length > 0 ? participantsLines.join('\n') : '- (не зафіксовано)',
    '',
    'ХРОНОЛОГІЯ РЕПЛІК (Таймкоди в обʼєднаному аудіофайлі):',
    timelineLines.length > 0 ? timelineLines.join('\n') : '- (порожньо)',
  ].join('\n');

  return {
    wavPath: outputWavPath,
    manifest,
    totalSpeechMs,
  };
}

export async function cleanupFiles(paths: readonly string[], dirToRemove?: string): Promise<void> {
  for (const filePath of paths) {
    await fs.rm(filePath, { force: true }).catch(() => undefined);
  }

  if (dirToRemove) {
    await fs.rm(dirToRemove, { recursive: true, force: true }).catch(() => undefined);
  }
}
