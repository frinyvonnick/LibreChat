import { expect, test } from '@playwright/test';
import type { UploadedFile } from '../helpers';
import {
  MOCK_ENDPOINTS,
  NEW_CHAT_PATH,
  messagesView,
  sendMessageAndWaitForCompletion,
  selectMockEndpoint,
  uniqueName,
  uploadViaUnifiedButton,
} from '../helpers';

/**
 * Fork (snotra), recette du 27/12: a CSV routed to `llmDeliveryPath: none` reaches the model only
 * through tools, and left no trace in the prompt; the model answered once in three that nothing
 * was attached. The user message now names each attached file and its id, on the turn it was
 * sent and once that turn is history. The fake model checks what it received.
 */
test('the model is told a file is attached, on its turn and in the history @scenario:attached-files-note', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto(NEW_CHAT_PATH, { timeout: 10_000 });
  /** Mock Provider B routes `text/csv` to `none` (e2e/config/librechat.e2e.yaml). */
  await selectMockEndpoint(page, MOCK_ENDPOINTS[1]);

  const fileName = `${uniqueName('ventes')}.csv`;
  const upload = await uploadViaUnifiedButton(page, {
    name: fileName,
    mimeType: 'text/csv',
    content: 'produit,quantite\npommes,40\npoires,60\n',
  });
  expect(upload.ok()).toBeTruthy();
  expect(((await upload.json()) as UploadedFile).llmDeliveryPath).toBe('none');

  await sendMessageAndWaitForCompletion(page, `E2E_ASSERT_ATTACHED_FILE:${fileName}`);
  await expect(messagesView(page).getByText('E2E attached file noted')).toBeVisible({
    timeout: 30_000,
  });

  /** The quoted name appears only in the note: the first message typed it unquoted. */
  const quotedName = JSON.stringify(fileName);
  await sendMessageAndWaitForCompletion(page, `E2E_ASSERT_HISTORY:${quotedName}`);
  await expect(
    messagesView(page).getByText(`E2E history assertion present: ${quotedName}`),
  ).toBeVisible({ timeout: 30_000 });
});
