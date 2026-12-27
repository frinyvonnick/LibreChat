import { buildApprovalPreview } from '../approval';

/** Fork (snotra) live-file-write: a listed agent's attached `create_file` names its content `text`. */
describe('buildApprovalPreview of a create_file whose content is named text', () => {
  test('shows the content as a new file', () => {
    const preview = buildApprovalPreview({
      name: 'create_file',
      source: 'librechat_code',
      tool_call_id: 'call-1',
      arguments: { overwrite: false, path: 'workspace/a.gd', text: 'extends Node' },
    });
    expect(preview.kind).toBe('create');
    expect(preview.target).toBe('workspace/a.gd');
    expect(preview.body).toBe('extends Node');
  });
});
