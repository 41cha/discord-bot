import fs from 'node:fs/promises';
import path from 'node:path';
import { extractTasks } from './extractTasks.js';

const FIXTURES_DIR = path.resolve(process.cwd(), 'fixtures');
const DEFAULT_PARTICIPANTS = ['Олена', 'Максим', 'Андрій'];

async function runAgentFixturesTest(): Promise<void> {
  const entries = await fs.readdir(FIXTURES_DIR);
  const fixtureFiles = entries
    .filter((file) => /^followup-.*\.txt$/i.test(file))
    .sort((a, b) => a.localeCompare(b));

  if (fixtureFiles.length === 0) {
    throw new Error(`У папці ${FIXTURES_DIR} не знайдено файлів followup-*.txt`);
  }

  const today = new Date();
  console.log(`=== agent:test ===`);
  console.log(`Дата (today): ${today.toISOString().slice(0, 10)}`);
  console.log(`Учасники: ${DEFAULT_PARTICIPANTS.join(', ')}\n`);

  for (const fileName of fixtureFiles) {
    const filePath = path.join(FIXTURES_DIR, fileName);
    const followUpText = await fs.readFile(filePath, 'utf8');

    console.log(`--- Фікстура: ${fileName} ---`);
    const tasks = await extractTasks(followUpText, DEFAULT_PARTICIPANTS, today);
    console.log(JSON.stringify({ tasks }, null, 2));
    console.log('');
  }
}

runAgentFixturesTest().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[agent:test] Помилка: ${message}`);
  process.exit(1);
});
