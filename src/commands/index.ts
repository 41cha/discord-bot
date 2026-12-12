import type {
  ChatInputCommandInteraction,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import { configCommand } from './config.js';
import { joinCommand } from './join.js';
import { mytasksCommand } from './mytasks.js';
import { pingCommand } from './ping.js';
import { recordCommand } from './record.js';
import { stopCommand } from './stop.js';
import { tasksFromFileCommand } from './tasksFromFile.js';
import { trelloDigestCommand } from './trelloDigest.js';

export interface SlashCommand {
  data: {
    name: string;
    toJSON: () => RESTPostAPIChatInputApplicationCommandsJSONBody;
  };
  execute: (interaction: ChatInputCommandInteraction) => Promise<void>;
}

export const commands: readonly SlashCommand[] = [
  pingCommand,
  joinCommand,
  recordCommand,
  stopCommand,
  tasksFromFileCommand,
  mytasksCommand,
  trelloDigestCommand,
  configCommand,
];

export const commandsByName: ReadonlyMap<string, SlashCommand> = new Map(
  commands.map((command) => [command.data.name, command]),
);
