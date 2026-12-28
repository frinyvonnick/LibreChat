import { MCPOptionsSchema } from '../mcp';

describe('oauthToolCatalog annotations (fork snotra)', () => {
  const server = {
    type: 'streamable-http',
    url: 'https://mcp.example.com/mcp',
    oauthPrompt: 'on_use',
  };

  it('keeps the standard MCP annotations an operator copies from the server', () => {
    const annotated = [
      { name: 'list_canvases', annotations: { title: 'List canvases', readOnlyHint: true } },
    ];
    expect(
      MCPOptionsSchema.parse({ ...server, oauthToolCatalog: annotated }).oauthToolCatalog,
    ).toEqual(annotated);
  });

  it.each([
    ['a hint that is not a boolean', { readOnlyHint: 'yes' }],
    ['a key that is not a standard annotation', { audience: 'all' }],
  ])('rejects annotations with %s', (_label, annotations) => {
    const invalid = [{ name: 'list_canvases', annotations }];
    expect(MCPOptionsSchema.safeParse({ ...server, oauthToolCatalog: invalid }).success).toBe(
      false,
    );
  });
});
