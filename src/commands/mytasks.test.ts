import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config.js', () => ({
  config: {
    TRELLO_LIST_ID: 'list_123',
  },
}));

vi.mock('../agent/team.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/team.js')>();
  return {
    ...actual,
    loadTeam: vi.fn(),
  };
});

vi.mock('../trello/client.js', () => ({
  getOpenListCards: vi.fn(),
}));

import { loadTeam } from '../agent/team.js';
import { getOpenListCards } from '../trello/client.js';
import { mytasksCommand } from './mytasks.js';

function createMockInteraction(userId: string) {
  const deferReply = vi.fn().mockResolvedValue(undefined);
  const editReply = vi.fn().mockResolvedValue(undefined);

  const interaction = {
    user: { id: userId },
    deferReply,
    editReply,
  } as unknown as ChatInputCommandInteraction;

  return { interaction, deferReply, editReply };
}

describe('/mytasks command', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('повертає лише відкриті картки користувача з посиланнями', async () => {
    vi.mocked(loadTeam).mockReturnValue([
      { name: 'Олена', discordId: 'user_olena', trelloMemberId: 'trello_olena' },
      { name: 'Максим', discordId: 'user_max', trelloMemberId: 'trello_max' },
    ]);
    vi.mocked(getOpenListCards).mockResolvedValue([
      {
        id: 'c1',
        name: 'Налаштувати алерти',
        url: 'https://trello.com/c/c1',
        shortUrl: 'https://trello.com/c/c1',
        due: '2026-12-15T12:00:00.000Z',
        dueComplete: false,
        closed: false,
        idMembers: ['trello_olena'],
        idList: 'list_123',
      },
      {
        id: 'c2',
        name: 'Чужа картка',
        url: 'https://trello.com/c/c2',
        shortUrl: 'https://trello.com/c/c2',
        due: null,
        dueComplete: false,
        closed: false,
        idMembers: ['trello_max'],
        idList: 'list_123',
      },
    ]);

    const { interaction, deferReply, editReply } = createMockInteraction('user_olena');
    await mytasksCommand.execute(interaction);

    expect(deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(getOpenListCards).toHaveBeenCalledWith('list_123');
    expect(editReply).toHaveBeenCalledTimes(1);

    const payload = editReply.mock.calls[0]?.[0] as { embeds: Array<{ data: { title?: string; description?: string } }> };
    const embedData = payload.embeds[0]?.data;
    expect(embedData?.title).toContain('1');
    expect(embedData?.description).toContain('[Налаштувати алерти](https://trello.com/c/c1)');
    expect(embedData?.description).not.toContain('Чужа картка');
  });

  it('повідомляє, якщо користувач не привʼязаний у team.json', async () => {
    vi.mocked(loadTeam).mockReturnValue([
      { name: 'Олена', discordId: 'user_olena', trelloMemberId: 'trello_olena' },
    ]);

    const { interaction, editReply } = createMockInteraction('unknown_user');
    await mytasksCommand.execute(interaction);

    expect(getOpenListCards).not.toHaveBeenCalled();
    expect(editReply).toHaveBeenCalledWith(expect.stringContaining('team.json'));
  });
});
