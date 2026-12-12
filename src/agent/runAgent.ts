import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type Client,
  type Guild,
  type GuildMember,
} from 'discord.js';
import { config } from '../config.js';
import {
  buildCreatedCardDmFallbackEmbed,
  dispatchCreatedCardDms,
} from '../services/notifications/dmDispatcher.js';
import {
  createCard,
  getBoardMembers,
  getListBoardId,
  type CreatedTrelloCard,
  type TrelloMember,
} from '../trello/client.js';
import { extractTasks, type Task } from './extractTasks.js';
import { findBestNameMatch, resolveAssignee, type ResolvedAssignee } from './team.js';

const KNESS_ENERGY_GREEN = 0x00a859;
const KNESS_SOLAR_AMBER = 0xf59e0b;
const MAX_EMBED_DESCRIPTION_LENGTH = 3800;
const DEFAULT_CONFIRM_TIMEOUT_MS = 10 * 60 * 1000;

const CONFIRM_BUTTON_ID = 'agent_confirm';
const CANCEL_BUTTON_ID = 'agent_cancel';

export interface AgentTargetChannel {
  send(options: {
    embeds: EmbedBuilder[];
    components?: ActionRowBuilder<ButtonBuilder>[];
  }): Promise<unknown>;
}

export interface RunAgentOptions {
  guild?: Guild;
  confirm?: {
    initiatorUserId: string;
    timeoutMs?: number;
  };
  dm?: {
    client: Client;
    guildName: string;
    meetingTitle: string;
  };
}

export interface RunAgentItemResult {
  task: Task;
  resolved: ResolvedAssignee;
  card?: CreatedTrelloCard;
  error?: string;
}

export interface RunAgentResult {
  tasksCount: number;
  createdCount: number;
  failedCount: number;
  items: RunAgentItemResult[];
  pendingConfirmation?: boolean;
}

interface DraftTaskItem {
  task: Task;
  resolved: ResolvedAssignee;
}

interface InteractiveCollector {
  on(event: 'collect', listener: (interaction: ButtonInteraction) => void): unknown;
  on(event: 'end', listener: (collected: unknown, reason: string) => void): unknown;
  stop(reason?: string): void;
}

interface InteractiveMessage {
  createMessageComponentCollector(options: {
    componentType: ComponentType.Button;
    time: number;
  }): InteractiveCollector;
  edit(options: {
    embeds: EmbedBuilder[];
    components?: ActionRowBuilder<ButtonBuilder>[];
  }): Promise<unknown>;
}

function isInteractiveMessage(value: unknown): value is InteractiveMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.createMessageComponentCollector === 'function' &&
    typeof candidate.edit === 'function'
  );
}

export function formatHumanDate(isoDate: string | null): string {
  if (!isoDate) {
    return 'не визначено';
  }

  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return isoDate;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));

  if (Number.isNaN(utcDate.getTime())) {
    return isoDate;
  }

  return new Intl.DateTimeFormat('uk-UA', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(utcDate);
}

function formatTaskLines(lines: readonly string[]): string {
  let description = '';
  let omittedCount = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const block = lines[i] ?? '';
    const candidate = description ? `${description}\n\n${block}` : block;
    if (candidate.length > MAX_EMBED_DESCRIPTION_LENGTH) {
      omittedCount = lines.length - i;
      break;
    }
    description = candidate;
  }

  if (omittedCount > 0) {
    description = `${description}\n\n…і ще ${omittedCount} задач(і) не вмістилися в ліміт повідомлення.`;
  }

  return description;
}

function buildDraftEmbed(draftItems: readonly DraftTaskItem[]): EmbedBuilder {
  const lines = draftItems.map((item, index) => {
    const assigneeText = item.resolved.discordId
      ? `<@${item.resolved.discordId}>`
      : 'не визначено';
    const dueText = formatHumanDate(item.task.due);
    return `${index + 1}. **${item.task.title}**\nВідповідальний: ${assigneeText} • Дедлайн: ${dueText}`;
  });

  return new EmbedBuilder()
    .setColor(KNESS_SOLAR_AMBER)
    .setTitle(`Чернетка задач після зустрічі · ${draftItems.length}`)
    .setDescription(formatTaskLines(lines))
    .setFooter({ text: 'Натисніть «Підтвердити» для створення карток у Trello (діє 10 хв)' })
    .setTimestamp();
}

function buildTasksEmbed(items: readonly RunAgentItemResult[]): EmbedBuilder {
  const hasFailures = items.some((item) => item.error !== undefined);
  const embed = new EmbedBuilder()
    .setColor(hasFailures ? KNESS_SOLAR_AMBER : KNESS_ENERGY_GREEN)
    .setTitle(`Задачі після зустрічі · ${items.length}`)
    .setTimestamp();

  if (items.length === 0) {
    embed.setDescription('За підсумками зустрічі нових задач не знайдено.');
    return embed;
  }

  const lines = items.map((item, index) => {
    const assigneeText = item.resolved.discordId
      ? `<@${item.resolved.discordId}>`
      : 'не визначено';
    const dueText = formatHumanDate(item.task.due);
    const cardText = item.card
      ? `[Відкрити картку](${item.card.shortUrl})`
      : '❌ Помилка створення картки в Trello';

    return `${index + 1}. **${item.task.title}**\nВідповідальний: ${assigneeText} • Дедлайн: ${dueText} • ${cardText}`;
  });

  embed.setDescription(formatTaskLines(lines));
  return embed;
}

function buildActionButtonsRow(disabled: boolean): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(CONFIRM_BUTTON_ID)
      .setLabel('Підтвердити')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(CANCEL_BUTTON_ID)
      .setLabel('Скасувати')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  );
}

async function createTrelloCardsForDraft(
  draftItems: readonly DraftTaskItem[],
): Promise<{ createdCount: number; failedCount: number; items: RunAgentItemResult[] }> {
  const items: RunAgentItemResult[] = [];
  let createdCount = 0;
  let failedCount = 0;

  for (const draft of draftItems) {
    try {
      const card = await createCard({
        listId: config.TRELLO_LIST_ID,
        name: draft.task.title,
        desc: draft.task.description,
        due: draft.task.due ?? undefined,
        memberIds: draft.resolved.trelloMemberId ? [draft.resolved.trelloMemberId] : undefined,
      });

      createdCount += 1;
      items.push({ task: draft.task, resolved: draft.resolved, card });
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(
        `[agent] Не вдалося створити картку Trello для "${draft.task.title}": ${errorMessage}`,
      );
      failedCount += 1;
      items.push({ task: draft.task, resolved: draft.resolved, error: errorMessage });
    }
  }

  return { createdCount, failedCount, items };
}

async function notifyAssigneesWithCardLinks(
  items: readonly RunAgentItemResult[],
  channel: AgentTargetChannel,
  dmOptions?: RunAgentOptions['dm'],
): Promise<void> {
  if (!dmOptions || items.length === 0) {
    return;
  }

  const dmItems = items
    .filter((item) => Boolean(item.resolved.discordId))
    .map((item) => ({
      title: item.task.title,
      due: item.task.due,
      discordId: item.resolved.discordId,
      cardUrl: item.card?.shortUrl,
    }));

  if (dmItems.length === 0) {
    return;
  }

  const summary = await dispatchCreatedCardDms(
    dmOptions.client,
    dmItems,
    dmOptions.meetingTitle,
    dmOptions.guildName,
  );

  if (summary.fallbackUsers.length > 0) {
    const fallbackEmbed = buildCreatedCardDmFallbackEmbed(
      summary.fallbackUsers,
      dmOptions.meetingTitle,
    );
    await channel.send({ embeds: [fallbackEmbed] });
  }
}

async function resolveDraftItems(
  tasks: readonly Task[],
  guild?: Guild,
): Promise<DraftTaskItem[]> {
  const initialItems: DraftTaskItem[] = tasks.map((task) => {
    let resolved: ResolvedAssignee = {};
    if (task.assignee) {
      try {
        resolved = resolveAssignee(task.assignee);
      } catch {
        resolved = {};
      }
    }
    return { task, resolved };
  });

  const needsDiscordLookup = Boolean(
    guild && initialItems.some((item) => item.task.assignee && !item.resolved.discordId),
  );
  const needsTrelloLookup = initialItems.some(
    (item) => item.task.assignee && !item.resolved.trelloMemberId,
  );

  let guildMembers: GuildMember[] = [];
  if (needsDiscordLookup && guild) {
    try {
      const fetched = await guild.members.fetch();
      guildMembers = Array.from(fetched.values()).filter((m) => !m.user.bot);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      console.warn(`[agent] Не вдалося завантажити учасників Discord API: ${msg}`);
    }
  }

  let trelloMembers: TrelloMember[] = [];
  if (needsTrelloLookup) {
    try {
      const boardId = await getListBoardId(config.TRELLO_LIST_ID);
      trelloMembers = await getBoardMembers(boardId);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      console.warn(`[agent] Не вдалося завантажити учасників дошки Trello: ${msg}`);
    }
  }

  return initialItems.map((item) => {
    if (!item.task.assignee) {
      return item;
    }

    const nextResolved: ResolvedAssignee = { ...item.resolved };

    if (!nextResolved.discordId && guildMembers.length > 0) {
      const matchedGuildMember = findBestNameMatch(item.task.assignee, guildMembers, (member) => [
        member.displayName,
        member.user.globalName ?? '',
        member.user.username,
      ]);
      if (matchedGuildMember) {
        nextResolved.discordId = matchedGuildMember.id;
      }
    }

    if (!nextResolved.trelloMemberId && trelloMembers.length > 0) {
      const matchedTrelloMember = findBestNameMatch(item.task.assignee, trelloMembers, (member) => [
        member.fullName,
        member.username,
      ]);
      if (matchedTrelloMember) {
        nextResolved.trelloMemberId = matchedTrelloMember.id;
      }
    }

    return { task: item.task, resolved: nextResolved };
  });
}

export async function runAgent(
  followUpText: string,
  participants: string[],
  channel: AgentTargetChannel,
  options?: RunAgentOptions,
): Promise<RunAgentResult> {
  const tasks = await extractTasks(followUpText, participants, new Date());
  const draftItems = await resolveDraftItems(tasks, options?.guild);

  if (!options?.confirm || draftItems.length === 0) {
    const { createdCount, failedCount, items } = await createTrelloCardsForDraft(draftItems);
    const embed = buildTasksEmbed(items);
    await channel.send({ embeds: [embed] });
    await notifyAssigneesWithCardLinks(items, channel, options?.dm).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[agent] Помилка розсилки DM із посиланнями: ${msg}`);
    });

    return {
      tasksCount: tasks.length,
      createdCount,
      failedCount,
      items,
    };
  }

  const { initiatorUserId, timeoutMs = DEFAULT_CONFIRM_TIMEOUT_MS } = options.confirm;
  const draftEmbed = buildDraftEmbed(draftItems);
  const activeRow = buildActionButtonsRow(false);
  const disabledRow = buildActionButtonsRow(true);

  const sentMessage = await channel.send({
    embeds: [draftEmbed],
    components: [activeRow],
  });

  if (isInteractiveMessage(sentMessage)) {
    const collector = sentMessage.createMessageComponentCollector({
      componentType: ComponentType.Button,
      time: timeoutMs,
    });

    let isHandled = false;

    collector.on('collect', async (buttonInteraction: ButtonInteraction) => {
      if (buttonInteraction.user.id !== initiatorUserId) {
        await buttonInteraction
          .reply({
            content:
              'Підтвердити або скасувати створення карток може лише той, хто запустив зустріч.',
            flags: MessageFlags.Ephemeral,
          })
          .catch(() => undefined);
        return;
      }

      if (isHandled) {
        return;
      }
      isHandled = true;

      if (buttonInteraction.customId === CANCEL_BUTTON_ID) {
        collector.stop('cancelled');
        const cancelledEmbed = EmbedBuilder.from(draftEmbed)
          .setColor(KNESS_SOLAR_AMBER)
          .setFooter({ text: '❌ Створення карток у Trello скасовано організатором.' });
        await buttonInteraction
          .update({ embeds: [cancelledEmbed], components: [disabledRow] })
          .catch(() => undefined);
        return;
      }

      if (buttonInteraction.customId === CONFIRM_BUTTON_ID) {
        collector.stop('confirmed');
        const loadingEmbed = EmbedBuilder.from(draftEmbed).setFooter({
          text: '⏳ Створюю картки в Trello...',
        });
        await buttonInteraction
          .update({ embeds: [loadingEmbed], components: [disabledRow] })
          .catch(() => undefined);

        const { items } = await createTrelloCardsForDraft(draftItems);
        const finalEmbed = buildTasksEmbed(items);
        await sentMessage.edit({ embeds: [finalEmbed], components: [] }).catch(() => undefined);
        await notifyAssigneesWithCardLinks(items, channel, options.dm).catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          console.error(`[agent] Помилка розсилки DM із посиланнями: ${msg}`);
        });
      }
    });

    collector.on('end', (_collected, reason) => {
      if (reason === 'time' && !isHandled) {
        const expiredEmbed = EmbedBuilder.from(draftEmbed).setFooter({
          text: '⏰ Час очікування (10 хв) вичерпано — кнопки вимкнено.',
        });
        sentMessage.edit({ embeds: [expiredEmbed], components: [disabledRow] }).catch(() => undefined);
      }
    });
  }

  return {
    tasksCount: tasks.length,
    createdCount: 0,
    failedCount: 0,
    items: draftItems.map((draft) => ({ task: draft.task, resolved: draft.resolved })),
    pendingConfirmation: true,
  };
}
