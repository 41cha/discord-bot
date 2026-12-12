import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Client, SendableChannels } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tempDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kness-watcher-'));

vi.mock('../../config.js', () => ({
  config: {
    DATA_DIR: tempDataDir,
    GUILD_ID: 'guild_1',
    TRELLO_LIST_ID: 'list_todo',
    TRELLO_DONE_LIST_ID: '',
    NOTIFY_CHANNEL_ID: '',
  },
}));

vi.mock('../../agent/team.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../agent/team.js')>();
  return {
    ...actual,
    loadTeam: vi.fn(() => [
      {
        name: 'Олена',
        discordId: 'discord_olena',
        trelloMemberId: 'trello_olena',
      },
    ]),
  };
});

const getListBoardIdMock = vi.fn();
const getBoardListsMock = vi.fn();
const getOpenBoardCardsMock = vi.fn();
const getBoardMembersMock = vi.fn();

vi.mock('../../trello/client.js', () => ({
  getListBoardId: getListBoardIdMock,
  getBoardLists: getBoardListsMock,
  getOpenBoardCards: getOpenBoardCardsMock,
  getBoardMembers: getBoardMembersMock,
}));

const { runDailyTrelloCheck } = await import('./trelloWatcher.js');

describe('trelloWatcher', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await fs.rm(path.join(tempDataDir, 'trello-watch.json'), { force: true });
    getListBoardIdMock.mockResolvedValue('board_1');
    getBoardListsMock.mockResolvedValue([
      { id: 'list_todo', name: 'Треба зробити', closed: false },
      { id: 'list_doing', name: 'Робиться', closed: false },
      { id: 'list_done', name: 'Готово', closed: false },
    ]);
    getBoardMembersMock.mockResolvedValue([
      { id: 'trello_olena', fullName: 'Олена', username: 'olena' },
    ]);
  });

  afterEach(async () => {
    await fs.rm(path.join(tempDataDir, 'trello-watch.json'), { force: true });
  });

  it('за 1 день до дедлайну нагадує лише користувачу в DM (без загального чату)', async () => {
    const now = new Date('2026-12-12T09:00:00.000Z');
    getOpenBoardCardsMock.mockResolvedValue([
      {
        id: 'card_upcoming',
        name: 'Підготувати звіт',
        url: 'https://trello.com/c/u1',
        shortUrl: 'https://trello.com/c/u1',
        due: '2026-12-13T09:00:00.000Z',
        dueComplete: false,
        closed: false,
        idMembers: ['trello_olena'],
        idList: 'list_todo',
      },
    ]);

    const dmSend = vi.fn().mockResolvedValue(undefined);
    const channelSend = vi.fn().mockResolvedValue(undefined);
    const mockClient = {
      users: { fetch: vi.fn().mockResolvedValue({ send: dmSend }) },
      guilds: { cache: new Map() },
      channels: { fetch: vi.fn() },
    } as unknown as Client;
    const mockChannel = { send: channelSend } as unknown as SendableChannels;

    const summary = await runDailyTrelloCheck(mockClient, {
      fallbackChannel: mockChannel,
      now,
    });

    expect(summary.upcomingDmCount).toBe(1);
    expect(summary.overdueCount).toBe(0);
    expect(dmSend).toHaveBeenCalledTimes(1);
    expect(channelSend).not.toHaveBeenCalled();
  });

  it('при простроченій задачі пінгує людину в DM і в загальний чат', async () => {
    const now = new Date('2026-12-12T09:00:00.000Z');
    getOpenBoardCardsMock.mockResolvedValue([
      {
        id: 'card_overdue',
        name: 'Виправити баг',
        url: 'https://trello.com/c/o1',
        shortUrl: 'https://trello.com/c/o1',
        due: '2026-12-11T12:00:00.000Z',
        dueComplete: false,
        closed: false,
        idMembers: ['trello_olena'],
        idList: 'list_todo',
      },
    ]);

    const dmSend = vi.fn().mockResolvedValue(undefined);
    const channelSend = vi.fn().mockResolvedValue(undefined);
    const mockClient = {
      users: { fetch: vi.fn().mockResolvedValue({ send: dmSend }) },
      guilds: { cache: new Map() },
      channels: { fetch: vi.fn() },
    } as unknown as Client;
    const mockChannel = { send: channelSend } as unknown as SendableChannels;

    const summary = await runDailyTrelloCheck(mockClient, {
      fallbackChannel: mockChannel,
      now,
    });

    expect(summary.overdueCount).toBe(1);
    expect(summary.channelNotified).toBe(true);
    expect(dmSend).toHaveBeenCalledTimes(1);
    expect(channelSend).toHaveBeenCalledTimes(1);

    const payload = channelSend.mock.calls[0]?.[0] as {
      embeds: Array<{ data: { description?: string } }>;
    };
    expect(payload.embeds[0]?.data.description).toContain('<@discord_olena>');
    expect(payload.embeds[0]?.data.description).toContain('Виправити баг');
  });

  it('повідомляє в загальний чат один раз, коли задача переходить у Готово', async () => {
    const dmSend = vi.fn().mockResolvedValue(undefined);
    const channelSend = vi.fn().mockResolvedValue(undefined);
    const mockClient = {
      users: { fetch: vi.fn().mockResolvedValue({ send: dmSend }) },
      guilds: { cache: new Map() },
      channels: { fetch: vi.fn() },
    } as unknown as Client;
    const mockChannel = { send: channelSend } as unknown as SendableChannels;

    // 1-й запуск: задача ще в роботі
    getOpenBoardCardsMock.mockResolvedValueOnce([
      {
        id: 'card_1',
        name: 'Задеплоїти сервіс',
        url: 'https://trello.com/c/d1',
        shortUrl: 'https://trello.com/c/d1',
        due: '2026-12-20T12:00:00.000Z',
        dueComplete: false,
        closed: false,
        idMembers: ['trello_olena'],
        idList: 'list_doing',
      },
    ]);
    await runDailyTrelloCheck(mockClient, {
      fallbackChannel: mockChannel,
      now: new Date('2026-12-12T09:00:00.000Z'),
    });
    expect(channelSend).not.toHaveBeenCalled();

    // 2-й запуск: задача перейшла в Готово
    getOpenBoardCardsMock.mockResolvedValueOnce([
      {
        id: 'card_1',
        name: 'Задеплоїти сервіс',
        url: 'https://trello.com/c/d1',
        shortUrl: 'https://trello.com/c/d1',
        due: '2026-12-20T12:00:00.000Z',
        dueComplete: false,
        closed: false,
        idMembers: ['trello_olena'],
        idList: 'list_done',
      },
    ]);
    const second = await runDailyTrelloCheck(mockClient, {
      fallbackChannel: mockChannel,
      now: new Date('2026-12-13T09:00:00.000Z'),
    });
    expect(second.completedCount).toBe(1);
    expect(channelSend).toHaveBeenCalledTimes(1);

    // 3-й запуск: повторно не дублює сповіщення
    getOpenBoardCardsMock.mockResolvedValueOnce([
      {
        id: 'card_1',
        name: 'Задеплоїти сервіс',
        url: 'https://trello.com/c/d1',
        shortUrl: 'https://trello.com/c/d1',
        due: '2026-12-20T12:00:00.000Z',
        dueComplete: false,
        closed: false,
        idMembers: ['trello_olena'],
        idList: 'list_done',
      },
    ]);
    const third = await runDailyTrelloCheck(mockClient, {
      fallbackChannel: mockChannel,
      now: new Date('2026-12-14T09:00:00.000Z'),
    });
    expect(third.completedCount).toBe(0);
    expect(channelSend).toHaveBeenCalledTimes(1);
  });
});
