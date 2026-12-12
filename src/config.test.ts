import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kness-config-'));
const tempEnvPath = path.join(tempDir, '.env');

vi.stubEnv('DISCORD_TOKEN', 'discord_tok_123456');
vi.stubEnv('CLIENT_ID', '111111111111111111');
vi.stubEnv('GUILD_ID', '222222222222222222');
vi.stubEnv('GEMINI_API_KEY', 'AIzaSyTestKey9876');
vi.stubEnv('TRELLO_KEY', 'trello_key_1234');
vi.stubEnv('TRELLO_TOKEN', 'trello_token_5678');
vi.stubEnv('TRELLO_LIST_ID', 'list_abc_123');

const { config, maskSecret, updateRuntimeConfig, upsertEnvContent } = await import('./config.js');

describe('runtime config updates', () => {
  beforeEach(async () => {
    await fs.writeFile(
      tempEnvPath,
      [
        '# Коментар',
        'GEMINI_API_KEY=AIzaSyTestKey9876',
        'GEMINI_MODEL=gemini-3.5-flash-lite',
        'TRELLO_LIST_ID=list_abc_123',
      ].join('\n'),
      'utf8',
    );
  });

  afterEach(async () => {
    await fs.rm(tempEnvPath, { force: true });
    vi.unstubAllEnvs();
  });

  it('маскує секретні ключі без витоку повного значення', () => {
    expect(maskSecret('AIzaSyTestKey9876')).toBe('••••••9876');
    expect(maskSecret('abc')).toBe('••••••');
    expect(maskSecret('')).toBe('(не задано)');
  });

  it('оновлює існуючі та додає нові ключі в .env без втрати коментарів', () => {
    const next = upsertEnvContent('# Header\nGEMINI_MODEL=old\n', {
      GEMINI_MODEL: 'gemini-new',
      NOTIFY_CHANNEL_ID: '999888777',
    });

    expect(next).toContain('# Header');
    expect(next).toContain('GEMINI_MODEL=gemini-new');
    expect(next).toContain('NOTIFY_CHANNEL_ID=999888777');
  });

  it('оновлює config у памʼяті та записує у .env через updateRuntimeConfig()', async () => {
    const result = await updateRuntimeConfig(
      {
        GEMINI_MODEL: 'gemini-custom-test',
        NOTIFY_CHANNEL_ID: '555666777',
      },
      tempEnvPath,
    );

    expect([...result.updatedKeys].sort()).toEqual(['GEMINI_MODEL', 'NOTIFY_CHANNEL_ID']);
    expect(result.requiresRestart).toBe(false);
    expect(config.GEMINI_MODEL).toBe('gemini-custom-test');
    expect(config.NOTIFY_CHANNEL_ID).toBe('555666777');

    const savedEnv = await fs.readFile(tempEnvPath, 'utf8');
    expect(savedEnv).toContain('GEMINI_MODEL=gemini-custom-test');
    expect(savedEnv).toContain('NOTIFY_CHANNEL_ID=555666777');
  });

  it('позначає requiresRestart=true при зміні DISCORD_TOKEN', async () => {
    const result = await updateRuntimeConfig(
      {
        DISCORD_TOKEN: 'new_discord_token_9999',
      },
      tempEnvPath,
    );

    expect(result.requiresRestart).toBe(true);
    expect(config.DISCORD_TOKEN).toBe('new_discord_token_9999');
  });
});
