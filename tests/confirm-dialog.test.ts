// "Are you sure?" questions use the app's own dialog (ui.tsx confirmDialog: title, red button for deleting, in the UI
// language), never the browser's grey "<site> says" box.
import { execSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('confirm questions', () => {
  it('no browser confirm() anywhere in the web app', () => {
    const hits = execSync(`grep -rnE "window\\.confirm\\(|confirmAsk\\(|[^a-zA-Z_.]confirm\\(" web/src --include=*.ts --include=*.tsx || true`, { encoding: 'utf8' })
      .split('\n')
      .filter((l) => l && !/web\/src\/ui\.tsx:.*window\.confirm === 'function' \? window\.confirm\(text\)/.test(l));
    expect(hits).toEqual([]);
  });
});
