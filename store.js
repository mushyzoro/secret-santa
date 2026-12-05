// One JSON file, written atomically. Fine for team and family sized events.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function openStore(dir) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'events.json');
  const data = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { events: {} };
  return {
    data,
    save() {
      writeFileSync(`${file}.tmp`, JSON.stringify(data), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    },
  };
}
