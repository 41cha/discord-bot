import { REST, Routes } from 'discord.js';
import { config } from './config.js';
import { commands } from './commands/index.js';

async function deployCommands(): Promise<void> {
  const payload = commands.map((command) => command.data.toJSON());
  const rest = new REST({ version: '10' }).setToken(config.DISCORD_TOKEN);

  console.log(`[deploy] Реєструю ${payload.length} slash-команд(у) для гільдії ${config.GUILD_ID}...`);

  const registered = await rest.put(
    Routes.applicationGuildCommands(config.CLIENT_ID, config.GUILD_ID),
    { body: payload },
  );

  const count = Array.isArray(registered) ? registered.length : payload.length;
  console.log(`[deploy] Успішно зареєстровано команд: ${count}`);
}

deployCommands().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[deploy] Не вдалося зареєструвати slash-команди: ${message}`);
  process.exit(1);
});
