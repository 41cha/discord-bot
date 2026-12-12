import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionRowBuilder, ButtonBuilder, EmbedBuilder } from 'discord.js';

vi.mock('../config.js', () => ({
  config: {
    TRELLO_LIST_ID: 'list_test_123',
  },
}));

const extractTasksMock = vi.fn();
vi.mock('./extractTasks.js', () => ({
  extractTasks: extractTasksMock,
}));

const resolveAssigneeMock = vi.fn();
vi.mock('./team.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./team.js')>();
  return {
    ...actual,
    resolveAssignee: resolveAssigneeMock,
  };
});

const createCardMock = vi.fn();
const getListBoardIdMock = vi.fn();
const getBoardMembersMock = vi.fn();
vi.mock('../trello/client.js', () => ({
  createCard: createCardMock,
  getListBoardId: getListBoardIdMock,
  getBoardMembers: getBoardMembersMock,
}));

const { runAgent, formatHumanDate } = await import('./runAgent.js');

describe('runAgent', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('створює картки в Trello та надсилає один короткий embed без опису', async () => {
    extractTasksMock.mockResolvedValue([
      {
        title: 'Налаштувати алерти',
        assignee: 'Максим',
        due: '2026-12-15',
        description: 'Детальний секретний контекст, який не має потрапити в embed',
      },
      {
        title: 'Прибрати старі бакети',
        assignee: null,
        due: null,
        description: 'Ще один опис задачі',
      },
    ]);

    resolveAssigneeMock.mockImplementation((name: string) => {
      if (name === 'Максим') {
        return { discordId: '222222222222222222', trelloMemberId: 'trello_max' };
      }
      return {};
    });

    createCardMock
      .mockResolvedValueOnce({
        id: 'card_1',
        url: 'https://trello.com/c/abc1/card-1',
        shortUrl: 'https://trello.com/c/abc1',
      })
      .mockResolvedValueOnce({
        id: 'card_2',
        url: 'https://trello.com/c/abc2/card-2',
        shortUrl: 'https://trello.com/c/abc2',
      });

    const sentPayloads: Array<{ embeds: EmbedBuilder[] }> = [];
    const mockChannel = {
      send: vi.fn(async (payload: { embeds: EmbedBuilder[] }) => {
        sentPayloads.push(payload);
      }),
    };

    const result = await runAgent('Текст follow-up', ['Максим'], mockChannel);

    expect(result.tasksCount).toBe(2);
    expect(result.createdCount).toBe(2);
    expect(result.failedCount).toBe(0);

    expect(createCardMock).toHaveBeenNthCalledWith(1, {
      listId: 'list_test_123',
      name: 'Налаштувати алерти',
      desc: 'Детальний секретний контекст, який не має потрапити в embed',
      due: '2026-12-15',
      memberIds: ['trello_max'],
    });
    expect(createCardMock).toHaveBeenNthCalledWith(2, {
      listId: 'list_test_123',
      name: 'Прибрати старі бакети',
      desc: 'Ще один опис задачі',
      due: undefined,
      memberIds: undefined,
    });

    expect(mockChannel.send).toHaveBeenCalledTimes(1);
    const embedJson = sentPayloads[0]?.embeds[0]?.toJSON();
    expect(embedJson?.title).toBe('Задачі після зустрічі · 2');
    expect(embedJson?.description).toContain('Налаштувати алерти');
    expect(embedJson?.description).toContain('<@222222222222222222>');
    expect(embedJson?.description).toContain(formatHumanDate('2026-12-15'));
    expect(embedJson?.description).toContain('https://trello.com/c/abc1');
    expect(embedJson?.description).toContain('не визначено');
    expect(embedJson?.description).not.toContain('Детальний секретний контекст');
    expect(embedJson?.description).not.toContain('Ще один опис задачі');
  });

  it('не падає при помилці однієї картки й створює решту', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    extractTasksMock.mockResolvedValue([
      {
        title: 'Перша задача',
        assignee: 'Олена',
        due: '2026-12-16',
        description: 'Опис 1',
      },
      {
        title: 'Друга задача',
        assignee: 'Андрій',
        due: null,
        description: 'Опис 2',
      },
    ]);

    resolveAssigneeMock.mockReturnValue({
      discordId: '111111111111111111',
      trelloMemberId: 'trello_1',
    });

    createCardMock
      .mockRejectedValueOnce(new Error('Trello API error 500: temporary failure'))
      .mockResolvedValueOnce({
        id: 'card_ok',
        url: 'https://trello.com/c/ok/card',
        shortUrl: 'https://trello.com/c/ok',
      });

    const sentPayloads: Array<{ embeds: EmbedBuilder[] }> = [];
    const mockChannel = {
      send: vi.fn(async (payload: { embeds: EmbedBuilder[] }) => {
        sentPayloads.push(payload);
      }),
    };

    const result = await runAgent('Текст', ['Олена', 'Андрій'], mockChannel);

    expect(result.tasksCount).toBe(2);
    expect(result.createdCount).toBe(1);
    expect(result.failedCount).toBe(1);
    expect(createCardMock).toHaveBeenCalledTimes(2);
    expect(mockChannel.send).toHaveBeenCalledTimes(1);

    const embedJson = sentPayloads[0]?.embeds[0]?.toJSON();
    expect(embedJson?.description).toContain('Перша задача');
    expect(embedJson?.description).toContain('Помилка створення картки в Trello');
    expect(embedJson?.description).toContain('Друга задача');
    expect(embedJson?.description).toContain('https://trello.com/c/ok');
  });

  it('у режимі підтвердження не створює картки до кліку Підтвердити, блокує чужого користувача й реагує на підтвердження', async () => {
    extractTasksMock.mockResolvedValue([
      {
        title: 'Перевірити стенд',
        assignee: 'Олена',
        due: '2026-12-18',
        description: 'Деталі стенду',
      },
    ]);
    resolveAssigneeMock.mockReturnValue({
      discordId: '111111111111111111',
      trelloMemberId: 'trello_olena',
    });
    createCardMock.mockResolvedValue({
      id: 'card_confirmed',
      url: 'https://trello.com/c/conf/1',
      shortUrl: 'https://trello.com/c/conf',
    });

    const collector = new EventEmitter() as EventEmitter & { stop: ReturnType<typeof vi.fn> };
    collector.stop = vi.fn();

    const editedPayloads: Array<{
      embeds: EmbedBuilder[];
      components?: ActionRowBuilder<ButtonBuilder>[];
    }> = [];
    const mockChannel = {
      send: vi.fn(async () => ({
        createMessageComponentCollector: vi.fn(() => collector),
        edit: vi.fn(
          async (payload: {
            embeds: EmbedBuilder[];
            components?: ActionRowBuilder<ButtonBuilder>[];
          }) => {
            editedPayloads.push(payload);
          },
        ),
      })),
    };

    const result = await runAgent('Текст', ['Олена'], mockChannel, {
      confirm: { initiatorUserId: 'initiator_1', timeoutMs: 600_000 },
    });

    expect(result.pendingConfirmation).toBe(true);
    expect(createCardMock).not.toHaveBeenCalled();

    // Чужий користувач отримує ephemeral-відмову
    const strangerReply = vi.fn(async () => {});
    collector.emit('collect', {
      user: { id: 'stranger_2' },
      customId: 'agent_confirm',
      reply: strangerReply,
    });
    expect(strangerReply).toHaveBeenCalledTimes(1);
    expect(createCardMock).not.toHaveBeenCalled();

    // Ініціатор підтверджує
    const initiatorUpdate = vi.fn(async () => {});
    collector.emit('collect', {
      user: { id: 'initiator_1' },
      customId: 'agent_confirm',
      update: initiatorUpdate,
    });

    await vi.waitFor(() => {
      expect(editedPayloads).toHaveLength(1);
    });

    expect(createCardMock).toHaveBeenCalledTimes(1);
    expect(editedPayloads[0]?.embeds[0]?.toJSON().description).toContain('https://trello.com/c/conf');
    expect(editedPayloads[0]?.components).toEqual([]);
  });

  it('при Скасувати або таймауті 10 хв вимикає кнопки і не створює картки', async () => {
    extractTasksMock.mockResolvedValue([
      {
        title: 'Оновити доки',
        assignee: null,
        due: null,
        description: '',
      },
    ]);

    const createCollector = () => {
      const c = new EventEmitter() as EventEmitter & { stop: ReturnType<typeof vi.fn> };
      c.stop = vi.fn();
      return c;
    };

    const collectorCancel = createCollector();
    const collectorTimeout = createCollector();

    const editedOnTimeout: Array<{
      embeds: EmbedBuilder[];
      components?: ActionRowBuilder<ButtonBuilder>[];
    }> = [];

    const mockChannelCancel = {
      send: vi.fn(async () => ({
        createMessageComponentCollector: vi.fn(() => collectorCancel),
        edit: vi.fn(async () => {}),
      })),
    };

    await runAgent('Текст', [], mockChannelCancel, {
      confirm: { initiatorUserId: 'initiator_1' },
    });

    const cancelUpdate = vi.fn(async () => {});
    collectorCancel.emit('collect', {
      user: { id: 'initiator_1' },
      customId: 'agent_cancel',
      update: cancelUpdate,
    });

    await vi.waitFor(() => {
      expect(cancelUpdate).toHaveBeenCalledTimes(1);
    });
    expect(createCardMock).not.toHaveBeenCalled();

    const mockChannelTimeout = {
      send: vi.fn(async () => ({
        createMessageComponentCollector: vi.fn(() => collectorTimeout),
        edit: vi.fn(
          async (payload: {
            embeds: EmbedBuilder[];
            components?: ActionRowBuilder<ButtonBuilder>[];
          }) => {
            editedOnTimeout.push(payload);
          },
        ),
      })),
    };

    await runAgent('Текст', [], mockChannelTimeout, {
      confirm: { initiatorUserId: 'initiator_1', timeoutMs: 600_000 },
    });

    collectorTimeout.emit('end', new Map(), 'time');

    await vi.waitFor(() => {
      expect(editedOnTimeout).toHaveLength(1);
    });

    const disabledComponents = editedOnTimeout[0]?.components?.[0]?.toJSON().components ?? [];
    expect(disabledComponents.every((btn) => btn.disabled === true)).toBe(true);
    expect(createCardMock).not.toHaveBeenCalled();
  });

  it('автоматично підтягує discordId через Discord API та trelloMemberId через Trello API за іменем', async () => {
    extractTasksMock.mockResolvedValue([
      {
        title: 'Оновити бота',
        assignee: 'Володимир',
        due: '2026-12-18',
        description: 'Тест автопошуку ID',
      },
    ]);

    resolveAssigneeMock.mockReturnValue({});
    getListBoardIdMock.mockResolvedValue('board_1');
    getBoardMembersMock.mockResolvedValue([
      {
        id: 'trello_volodymyr_99',
        fullName: 'Володимир Дзіміна',
        username: 'user43881173',
      },
    ]);
    createCardMock.mockResolvedValue({
      id: 'card_auto_1',
      url: 'https://trello.com/c/auto1',
      shortUrl: 'https://trello.com/c/auto1',
    });

    const mockGuild = {
      members: {
        fetch: vi.fn().mockResolvedValue(
          new Map([
            [
              'discord_volodymyr_88',
              {
                id: 'discord_volodymyr_88',
                displayName: 'Володимир',
                user: { bot: false, globalName: 'Volodymyr', username: 'vova' },
              },
            ],
          ]),
        ),
      },
    };

    const sentPayloads: Array<{ embeds: EmbedBuilder[] }> = [];
    const mockChannel = {
      send: vi.fn(async (payload: { embeds: EmbedBuilder[] }) => {
        sentPayloads.push(payload);
      }),
    };

    const result = await runAgent('Текст', ['Володимир'], mockChannel, {
      guild: mockGuild as never,
    });

    expect(result.createdCount).toBe(1);
    expect(createCardMock).toHaveBeenCalledWith(
      expect.objectContaining({
        memberIds: ['trello_volodymyr_99'],
      }),
    );
    const embedJson = sentPayloads[0]?.embeds[0]?.toJSON();
    expect(embedJson?.description).toContain('<@discord_volodymyr_88>');
  });
});
