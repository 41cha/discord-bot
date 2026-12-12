import http from 'node:http';
import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  Partials,
  PermissionsBitField,
} from 'discord.js';
import { config } from './config.js';
import { CONFIG_MODAL_IDS, handleConfigModalSubmit } from './commands/config.js';
import { commands, commandsByName } from './commands/index.js';
import { leaveVoice } from './services/audio/voiceManager.js';
import { finalizeMeetingRecording } from './services/meetingPipeline.js';
import { getActiveSession } from './services/storage/sessionStore.js';
import { startDailyTrelloScheduler } from './services/trello/trelloWatcher.js';
import { buildWelcomeEmbed } from './utils/discordFormatter.js';

const EMPTY_CHANNEL_STOP_DELAY_MS = 30_000;
const emptyChannelTimers = new Map<string, NodeJS.Timeout>();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Channel],
});

client.once(Events.ClientReady, (readyClient) => {
  console.log(
    `[bot] Залогінено як ${readyClient.user.tag} (модель: ${config.GEMINI_MODEL}, мова: ${config.DEFAULT_LANGUAGE})`,
  );
  startDailyTrelloScheduler(readyClient);
});

client.on(Events.GuildCreate, async (guild) => {
  const me = guild.members.me;
  const requiredPermissions = [
    PermissionsBitField.Flags.ViewChannel,
    PermissionsBitField.Flags.SendMessages,
    PermissionsBitField.Flags.EmbedLinks,
  ];

  const canSendInChannel = (channel: { isSendable: () => boolean; permissionsFor: (member: NonNullable<typeof me>) => Readonly<PermissionsBitField> | null } | null): boolean => {
    if (!channel || !channel.isSendable()) {
      return false;
    }
    if (!me) {
      return true;
    }
    return channel.permissionsFor(me)?.has(requiredPermissions) ?? false;
  };

  const targetChannel = canSendInChannel(guild.systemChannel)
    ? guild.systemChannel
    : guild.channels.cache.find(
        (channel) => !channel.isDMBased() && channel.isTextBased() && canSendInChannel(channel),
      );

  if (!targetChannel || !targetChannel.isSendable()) {
    console.warn(`[bot] Не знайдено доступного каналу для привітання на сервері ${guild.name}`);
    return;
  }

  const embed = buildWelcomeEmbed(commands.map((cmd) => cmd.data.toJSON()));
  await targetChannel.send({ embeds: [embed] }).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[bot] Не вдалося надіслати вітальне повідомлення на ${guild.name}: ${message}`);
  });
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isModalSubmit()) {
    if (CONFIG_MODAL_IDS.has(interaction.customId)) {
      try {
        await handleConfigModalSubmit(interaction);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Невідома помилка';
        console.error(`[bot] Помилка обробки модалки конфігурації: ${message}`);
        const replyContent = 'Не вдалося оновити конфігурацію.';
        if (interaction.replied || interaction.deferred) {
          await interaction
            .followUp({ content: replyContent, flags: MessageFlags.Ephemeral })
            .catch(() => undefined);
        } else {
          await interaction
            .reply({ content: replyContent, flags: MessageFlags.Ephemeral })
            .catch(() => undefined);
        }
      }
    }
    return;
  }

  if (!interaction.isChatInputCommand()) {
    return;
  }

  const command = commandsByName.get(interaction.commandName);
  if (!command) {
    console.warn(`[bot] Отримано невідому команду: /${interaction.commandName}`);
    return;
  }

  try {
    await command.execute(interaction);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Невідома помилка';
    console.error(`[bot] Помилка виконання /${interaction.commandName}: ${message}`);

    const replyContent = 'Сталася помилка під час виконання команди.';
    if (interaction.replied || interaction.deferred) {
      await interaction
        .followUp({ content: replyContent, flags: MessageFlags.Ephemeral })
        .catch(() => undefined);
    } else {
      await interaction
        .reply({ content: replyContent, flags: MessageFlags.Ephemeral })
        .catch(() => undefined);
    }
  }
});

client.on(Events.VoiceStateUpdate, (oldState, newState) => {
  const guild = newState.guild ?? oldState.guild;
  const session = getActiveSession(guild.id);
  if (!session) {
    return;
  }

  const voiceChannel = guild.channels.cache.get(session.voiceChannelId);
  if (!voiceChannel || !voiceChannel.isVoiceBased()) {
    return;
  }

  const humanCount = voiceChannel.members.filter((m) => !m.user.bot).size;
  if (humanCount > 0) {
    const existingTimer = emptyChannelTimers.get(guild.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      emptyChannelTimers.delete(guild.id);
    }
    return;
  }

  if (emptyChannelTimers.has(guild.id)) {
    return;
  }

  const timer = setTimeout(async () => {
    emptyChannelTimers.delete(guild.id);
    const active = getActiveSession(guild.id);
    if (!active || active.meetingId !== session.meetingId) {
      return;
    }

    const channel = guild.channels.cache.get(active.textChannelId);
    if (channel && channel.isSendable()) {
      await channel
        .send('👋 Усі учасники вийшли з голосового каналу — автоматично завершую запис...')
        .catch(() => undefined);
      await finalizeMeetingRecording(client, active, channel, guild.name, guild).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[voice] Помилка автофіналізації: ${msg}`);
      });
    }
    leaveVoice(guild.id);
  }, EMPTY_CHANNEL_STOP_DELAY_MS);

  emptyChannelTimers.set(guild.id, timer);
});

let healthServer: http.Server | undefined;
if (config.PORT !== undefined) {
  healthServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'kness-meeting-assistant' }));
  });
  healthServer.on('error', (error: Error) => {
    console.error(`[http] Помилка HTTP-сервера: ${error.message}`);
  });
  healthServer.listen(config.PORT, '0.0.0.0', () => {
    console.log(`[http] Healthcheck сервер запущено на порту ${config.PORT}`);
  });
}

client.on(Events.Error, (error: Error) => {
  console.error(`[bot] Помилка Discord-клієнта: ${error.message}`);
});

function setupGlobalErrorHandlers(): void {
  process.on('unhandledRejection', (reason: unknown) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    console.error(`[process] Необроблений проміс (unhandledRejection): ${message}`);
  });

  process.on('uncaughtException', (error: Error) => {
    console.error(`[process] Необроблений виняток (uncaughtException): ${error.message}`);
  });
}

setupGlobalErrorHandlers();

function setupGracefulShutdown(): void {
  const shutdown = (signal: string): void => {
    console.log(`[bot] Отримано ${signal}, завершую роботу...`);
    healthServer?.close();
    client.destroy();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

setupGracefulShutdown();

client.login(config.DISCORD_TOKEN).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[bot] Помилка входу в Discord: ${message}`);
  process.exit(1);
});
