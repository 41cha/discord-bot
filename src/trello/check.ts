import { getBoardLists, getBoardMembers, getMyBoards } from './client.js';

async function runTrelloCheck(): Promise<void> {
  const requestedBoardId = process.argv[2]?.trim();
  const boards = await getMyBoards();

  console.log(`\n=== Мої дошки Trello (${boards.length}) ===`);
  if (boards.length === 0) {
    console.log('Дошок не знайдено.');
    return;
  }

  for (const board of boards) {
    const status = board.closed ? ' [закрита]' : '';
    console.log(`- ${board.name}${status} | id: ${board.id} | ${board.shortUrl}`);
  }

  const selectedBoard = requestedBoardId
    ? boards.find((board) => board.id === requestedBoardId)
    : (boards.find((board) => !board.closed) ?? boards[0]);

  const selectedBoardId = requestedBoardId || selectedBoard?.id;
  if (!selectedBoardId) {
    return;
  }

  const selectedLabel = selectedBoard ? `${selectedBoard.name} (${selectedBoardId})` : selectedBoardId;
  console.log(`\n=== Обрана дошка: ${selectedLabel} ===`);

  const [lists, members] = await Promise.all([
    getBoardLists(selectedBoardId),
    getBoardMembers(selectedBoardId),
  ]);

  console.log(`\n--- Списки дошки (${lists.length}) ---`);
  if (lists.length === 0) {
    console.log('Списків не знайдено.');
  } else {
    for (const list of lists) {
      const status = list.closed ? ' [архівний]' : '';
      console.log(`- ${list.name}${status} | TRELLO_LIST_ID: ${list.id}`);
    }
  }

  console.log(`\n--- Учасники дошки (${members.length}) ---`);
  if (members.length === 0) {
    console.log('Учасників не знайдено.');
  } else {
    for (const member of members) {
      console.log(`- ${member.fullName} (@${member.username}) | trelloMemberId: ${member.id}`);
    }
  }

  if (boards.length > 1) {
    console.log('\nПідказка: щоб перевірити іншу дошку, виконай:');
    console.log('  npm run trello:check -- <boardId>');
  }
}

runTrelloCheck().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[trello:check] Помилка: ${message}`);
  process.exit(1);
});
