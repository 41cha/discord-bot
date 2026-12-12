import type {
  ChatInputCommandInteraction,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import { pingCommand } from './ping.js';

export interface SlashCommand {
  data: {
    name: string;
    toJSON: () => RESTPostAPIChatInputApplicationCommandsJSONBody;
  };
  execute: (interaction: ChatInputCommandInteraction) => Promise<void>;
}

export const commands: readonly SlashCommand[] = [pingCommand];

export const commandsByName: ReadonlyMap<string, SlashCommand> = new Map(
  commands.map((command) => [command.data.name, command]),
);
