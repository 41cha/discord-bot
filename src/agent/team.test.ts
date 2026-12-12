import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findTeamMemberByDiscordId, loadTeam, resolveAssignee, type TeamMember } from './team.js';

const SAMPLE_TEAM: readonly TeamMember[] = [
  {
    name: 'Олена',
    discordId: '111111111111111111',
    trelloMemberId: 'trello_olena_1',
  },
  {
    name: 'Максим',
    discordId: '222222222222222222',
    trelloMemberId: 'trello_maksym_2',
  },
  {
    name: 'Андрій',
    discordId: '333333333333333333',
    trelloMemberId: 'trello_andriy_3',
  },
];

describe('team resolution', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('знаходить учасника за точним збігом', () => {
    const result = resolveAssignee('Олена', SAMPLE_TEAM);
    expect(result).toEqual({
      discordId: '111111111111111111',
      trelloMemberId: 'trello_olena_1',
    });
  });

  it('знаходить учасника без урахування регістру', () => {
    const result = resolveAssignee('оЛеНа', SAMPLE_TEAM);
    expect(result).toEqual({
      discordId: '111111111111111111',
      trelloMemberId: 'trello_olena_1',
    });
  });

  it('нормалізує варіанти Макс / макс / Max до учасника команди', () => {
    const expected = {
      discordId: '222222222222222222',
      trelloMemberId: 'trello_maksym_2',
    };

    expect(resolveAssignee('Макс', SAMPLE_TEAM)).toEqual(expected);
    expect(resolveAssignee('макс', SAMPLE_TEAM)).toEqual(expected);
    expect(resolveAssignee('Max', SAMPLE_TEAM)).toEqual(expected);
  });

  it('повертає порожній обʼєкт і логує попередження без особистих даних для невідомого імені', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = resolveAssignee('Сергій Невідомий', SAMPLE_TEAM);

    expect(result).toEqual({});
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const warningMessage = String(warnSpy.mock.calls[0]?.[0] ?? '');
    expect(warningMessage).not.toContain('Сергій');
    expect(warningMessage).not.toContain('Невідомий');
  });

  it('читає та валідує JSON-файл команди через loadTeam()', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kness-team-'));
    const tempTeamPath = path.join(tempDir, 'team.json');
    try {
      fs.writeFileSync(tempTeamPath, JSON.stringify(SAMPLE_TEAM), 'utf8');
      const loaded = loadTeam(tempTeamPath);
      expect(loaded).toHaveLength(3);
      expect(loaded[1]?.name).toBe('Максим');
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('знаходить учасника за discordId через findTeamMemberByDiscordId()', () => {
    expect(findTeamMemberByDiscordId('222222222222222222', SAMPLE_TEAM)?.trelloMemberId).toBe(
      'trello_maksym_2',
    );
    expect(findTeamMemberByDiscordId('999999999999999999', SAMPLE_TEAM)).toBeUndefined();
  });
});
