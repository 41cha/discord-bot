import { DiscordAPIError, type Client } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCreatedCardDmFallbackEmbed,
  dispatchCreatedCardDms,
} from './dmDispatcher.js';

describe('dispatchCreatedCardDms', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('надсилає DM кожному учаснику з посиланнями на створені картки Trello', async () => {
    const sendMock = vi.fn().mockResolvedValue(undefined);
    const fetchMock = vi.fn().mockResolvedValue({ send: sendMock });
    const mockClient = { users: { fetch: fetchMock } } as unknown as Client;

    const summary = await dispatchCreatedCardDms(
      mockClient,
      [
        {
          title: 'Налаштувати алерти',
          due: '2026-12-15',
          discordId: 'user_1',
          cardUrl: 'https://trello.com/c/abc1',
        },
        {
          title: 'Оновити документацію',
          due: null,
          discordId: 'user_1',
          cardUrl: 'https://trello.com/c/abc2',
        },
      ],
      'Щотижневий синк',
      'KNESS Test',
    );

    expect(summary.sentCount).toBe(1);
    expect(summary.fallbackUsers).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledWith('user_1');
    expect(sendMock).toHaveBeenCalledTimes(1);

    const payload = sendMock.mock.calls[0]?.[0] as {
      embeds: Array<{ data: { title?: string; description?: string } }>;
    };
    const description = payload.embeds[0]?.data.description ?? '';
    expect(description).toContain('Налаштувати алерти');
    expect(description).toContain('https://trello.com/c/abc1');
    expect(description).toContain('Оновити документацію');
    expect(description).toContain('https://trello.com/c/abc2');
  });

  it('повертає fallbackUsers при закритих DM (50007) і будує fallback-embed із посиланнями', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const apiError = Object.create(DiscordAPIError.prototype) as DiscordAPIError & { code: number };
    apiError.code = 50007;

    const fetchMock = vi.fn().mockResolvedValue({
      send: vi.fn().mockRejectedValue(apiError),
    });
    const mockClient = { users: { fetch: fetchMock } } as unknown as Client;

    const summary = await dispatchCreatedCardDms(
      mockClient,
      [
        {
          title: 'Перевірити стенд',
          due: '2026-12-16',
          discordId: 'user_closed',
          cardUrl: 'https://trello.com/c/xyz9',
        },
      ],
      'Синк по релізу',
      'KNESS Test',
    );

    expect(summary.sentCount).toBe(0);
    expect(summary.fallbackUsers).toHaveLength(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    const fallbackEmbed = buildCreatedCardDmFallbackEmbed(summary.fallbackUsers, 'Синк по релізу');
    const json = fallbackEmbed.toJSON();
    expect(json.description).toContain('<@user_closed>');
    expect(json.description).toContain('Перевірити стенд');
    expect(json.description).toContain('https://trello.com/c/xyz9');
  });
});
