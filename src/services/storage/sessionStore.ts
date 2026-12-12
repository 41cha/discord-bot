import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../../config.js';
import type { StoredMeeting } from '../../types/meeting.js';
import type { AudioRecorder } from '../audio/audioRecorder.js';

export interface ActiveRecordingSession {
  meetingId: string;
  guildId: string;
  textChannelId: string;
  voiceChannelId: string;
  startedByUserId: string;
  startedAt: string;
  sessionDir: string;
  recorder: AudioRecorder;
  maxDurationTimer?: NodeJS.Timeout;
}

const activeSessions = new Map<string, ActiveRecordingSession>();

export function getActiveSession(guildId: string): ActiveRecordingSession | undefined {
  return activeSessions.get(guildId);
}

export function setActiveSession(session: ActiveRecordingSession): void {
  activeSessions.set(session.guildId, session);
}

export function removeActiveSession(guildId: string): ActiveRecordingSession | undefined {
  const existing = activeSessions.get(guildId);
  if (existing?.maxDurationTimer) {
    clearTimeout(existing.maxDurationTimer);
  }
  activeSessions.delete(guildId);
  return existing;
}

export async function saveCompletedMeeting(meeting: StoredMeeting): Promise<void> {
  const dataDir = path.resolve(process.cwd(), config.DATA_DIR);
  const meetingsFile = path.join(dataDir, 'meetings.json');
  await fs.mkdir(dataDir, { recursive: true });

  let existing: StoredMeeting[] = [];
  try {
    const raw = await fs.readFile(meetingsFile, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      existing = parsed as StoredMeeting[];
    }
  } catch {
    existing = [];
  }

  existing.push(meeting);
  await fs.writeFile(meetingsFile, JSON.stringify(existing, null, 2), 'utf8');
}
