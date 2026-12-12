import { Client, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import { config } from './config.js';
import { commandsByName } from './commands/index.js';

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.once(Events.ClientReady, (readyClient) => {
  console.log(
    `[bot] Залогінено як ${readyClient.user.tag} (модель: ${config.GEMINI_MODEL}, мова: ${config.DEFAULT_LANGUAGE})`,
  );
});

client.on(Events.InteractionCreate, async (interaction) => {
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
      await interaction.followUp({ content: replyContent, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ content: replyContent, flags: MessageFlags.Ephemeral });
    }
  }
});

function setupGracefulShutdown(): void {
  const shutdown = (signal: string): void => {
    console.log(`[bot] Отримано ${signal}, завершую роботу...`);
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
