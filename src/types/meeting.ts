export type TaskPriority = 'high' | 'medium' | 'low';

export interface ParticipantMeta {
  userId: string;
  username: string;
  displayName: string;
}

export interface UtteranceSegment {
  id: string;
  userId: string;
  displayName: string;
  rawPcmPath: string;
  startOffsetMs: number;
  endOffsetMs: number;
  durationMs: number;
}

export interface FollowUpActionItem {
  assignee_id: string | null;
  assignee_name: string;
  task: string;
  deadline: string;
  priority: TaskPriority;
}

export interface FollowUpResult {
  meeting_title: string;
  language: 'uk' | 'en' | 'mixed';
  summary: string;
  decisions: string[];
  action_items: FollowUpActionItem[];
  open_questions: string[];
  transcript?: string;
}

export interface StoredMeeting {
  meetingId: string;
  guildId: string;
  textChannelId: string;
  voiceChannelId: string;
  startedByUserId: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  participants: ParticipantMeta[];
  followUp: FollowUpResult;
}
