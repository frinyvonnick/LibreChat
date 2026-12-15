import {
  isCanvasEmbedUrl,
  matchCanvasDropTool,
  readPageBaseHost,
  readCanvasPage,
  canvasPageArtifactId,
  findCanvasPageArtifactId,
  readResolvedCanvasPage,
  CANVAS_DROP_AUTO_OPEN_TOOLS,
  CANVAS_DROP_CARD_ONLY_TOOLS,
  CANVAS_PAGE_ARTIFACT_TYPE,
} from './canvasDropTools';
import { isPreviewOnlyArtifact } from '~/utils/artifacts';

/**
 * Tools declared by canvas-drop on the `snotra` branch of the fork (upstream `87f8ec6c` plus
 * `create_embed_link`), read from `apps/server/src/mcp/tool-roles.ts`. Refresh this list on
 * every canvas-drop bump: the two lists below must only name tools that still exist.
 */
const CANVAS_DROP_DECLARED_TOOLS = [
  'add_canvas_alias',
  'add_files',
  'add_team_member',
  'archive_canvas',
  'begin_deploy',
  'cancel_team_invite',
  'choose_canvas',
  'clone_canvas',
  'confirm_publication',
  'create_canvas',
  'create_embed_link',
  'create_team',
  'delete_canvas',
  'delete_draft_file',
  'delete_team',
  'delete_version',
  'deploy_canvas',
  'explain_access',
  'finalize_deploy',
  'get_canvas',
  'get_canvas_file',
  'get_canvas_usage',
  'get_draft',
  'get_link_card',
  'grant_access',
  'import_draft',
  'inspect_version',
  'invite_to_canvas',
  'list_access',
  'list_canvas_connections',
  'list_canvases',
  'list_pins',
  'list_shared_canvases',
  'list_team_members',
  'list_teams',
  'list_versions',
  'preview_version_prune',
  'prune_versions',
  'publish_changes',
  'publish_draft',
  'read_draft_file',
  'regenerate_deploy_key',
  'remove_canvas_alias',
  'remove_team_member',
  'rename_draft_file',
  'rename_team',
  'restore_draft',
  'restore_draft_file',
  'review_canvas',
  'revoke_access',
  'rollback_canvas',
  'search_canvases',
  'search_people',
  'set_access_role',
  'set_canvas_preview',
  'set_canvas_slug',
  'set_capabilities',
  'transfer_canvas',
  'unarchive_canvas',
  'unpublish_canvas',
  'update_canvas',
  'update_pin',
  'whoami',
  'write_draft_file',
];

const PAGE_URL = 'https://ma-page.yvonnickfrin.page/';

describe('canvas-drop tool lists', () => {
  it('names only tools canvas-drop declares', () => {
    for (const tool of [...CANVAS_DROP_AUTO_OPEN_TOOLS, ...CANVAS_DROP_CARD_ONLY_TOOLS]) {
      expect(CANVAS_DROP_DECLARED_TOOLS).toContain(tool);
    }
  });

  it('puts no tool in both lists', () => {
    const autoOpen = new Set<string>(CANVAS_DROP_AUTO_OPEN_TOOLS);
    expect(CANVAS_DROP_CARD_ONLY_TOOLS.filter((tool) => autoOpen.has(tool))).toEqual([]);
  });

  it('never routes the hidden embed-link tool', () => {
    expect(matchCanvasDropTool('create_embed_link_mcp_canvas-drop')).toBeNull();
  });
});

describe('matchCanvasDropTool', () => {
  it.each([
    'deploy_canvas',
    'finalize_deploy',
    'publish_changes',
    'publish_draft',
    'confirm_publication',
    'rollback_canvas',
    'get_canvas',
  ])('opens the panel on its own for %s', (tool) => {
    expect(matchCanvasDropTool(`${tool}_mcp_canvas-drop`)).toEqual({ tool, autoOpen: true });
  });

  it.each(['create_canvas', 'update_canvas'])('draws a card to click for %s', (tool) => {
    expect(matchCanvasDropTool(`${tool}_mcp_canvas-drop`)).toEqual({ tool, autoOpen: false });
  });

  it.each([
    'get_canvas_file_mcp_canvas-drop',
    'deploy_canvas_mcp_other-server',
    'deploy_canvas',
    'deploy_canvas_mcp_canvas-drop_extra',
    '',
    undefined,
  ])('ignores %s', (name) => {
    expect(matchCanvasDropTool(name)).toBeNull();
  });
});

describe('readCanvasPage', () => {
  const deployOutput = JSON.stringify({ versionId: 'v2', url: PAGE_URL });

  it('takes the id from the arguments of a publishing tool', () => {
    expect(
      readCanvasPage({
        name: 'deploy_canvas_mcp_canvas-drop',
        args: JSON.stringify({ id: 'cnv_1', files: [] }),
        output: deployOutput,
      }),
    ).toEqual({ canvasId: 'cnv_1', url: PAGE_URL, autoOpen: true });
  });

  it('reads arguments given as an object', () => {
    expect(
      readCanvasPage({
        name: 'publish_changes_mcp_canvas-drop',
        args: { id: 'cnv_1' },
        output: '{}',
      }),
    ).toEqual({ canvasId: 'cnv_1', url: null, autoOpen: true });
  });

  it('takes the id from the answer of get_canvas, called by reference', () => {
    expect(
      readCanvasPage({
        name: 'get_canvas_mcp_canvas-drop',
        args: { ref: 'ma-page' },
        output: JSON.stringify({ id: 'cnv_1', url: PAGE_URL }),
      }),
    ).toEqual({ canvasId: 'cnv_1', url: PAGE_URL, autoOpen: true });
  });

  it('takes the id from the answer of create_canvas', () => {
    expect(
      readCanvasPage({
        name: 'create_canvas_mcp_canvas-drop',
        args: JSON.stringify({ title: 'Ma page', id: 'not-this-one' }),
        output: JSON.stringify({ id: 'cnv_new', slug: 'ma-page', url: PAGE_URL }),
      }),
    ).toEqual({ canvasId: 'cnv_new', url: PAGE_URL, autoOpen: false });
  });

  it.each([
    ['an error output', 'Error: canvas not found'],
    ['a refusal', 'canvas not found'],
    ['an empty output', ''],
    ['a JSON array', '[]'],
    ['truncated JSON', '{"id": "cnv_'],
  ])('draws nothing for %s', (_label, output) => {
    expect(
      readCanvasPage({ name: 'deploy_canvas_mcp_canvas-drop', args: { id: 'cnv_1' }, output }),
    ).toBeNull();
  });

  it('draws nothing while the call has no output yet', () => {
    expect(
      readCanvasPage({ name: 'deploy_canvas_mcp_canvas-drop', args: { id: 'cnv_1' } }),
    ).toBeNull();
  });

  it('draws nothing for a failed run step', () => {
    expect(
      readCanvasPage({
        name: 'deploy_canvas_mcp_canvas-drop',
        args: { id: 'cnv_1' },
        output: deployOutput,
        failed: true,
      }),
    ).toBeNull();
  });

  it.each([undefined, '', '../admin', 'a'.repeat(129), 42])('draws nothing for the id %p', (id) => {
    expect(
      readCanvasPage({ name: 'deploy_canvas_mcp_canvas-drop', args: { id }, output: '{}' }),
    ).toBeNull();
  });

  it.each([
    'http://ma-page.yvonnickfrin.page/',
    'javascript:alert(1)',
    'not a url',
    42,
    'https://evil.example/',
    'https://ma-page.yvonnickfrin.page.evil.example/',
  ])('keeps no tab address for %p', (url) => {
    expect(
      readCanvasPage({
        name: 'deploy_canvas_mcp_canvas-drop',
        args: { id: 'cnv_1' },
        output: JSON.stringify({ url }),
      })?.url,
    ).toBeNull();
  });

  it('ignores another tool', () => {
    expect(
      readCanvasPage({
        name: 'get_canvas_file_mcp_canvas-drop',
        args: { id: 'cnv_1' },
        output: '{}',
      }),
    ).toBeNull();
  });
});

describe('canvasPageArtifactId', () => {
  it('gives one artifact per page', () => {
    expect(canvasPageArtifactId('cnv_1')).toBe(canvasPageArtifactId('cnv_1'));
    expect(canvasPageArtifactId('cnv_1')).not.toBe(canvasPageArtifactId('cnv_2'));
  });
});

describe('isCanvasEmbedUrl', () => {
  const token = 'cdl1.eyJjIjoiYWJjIn0.c2lnbmF0dXJl';
  const entry = `https://ma-page.yvonnickfrin.page/.well-known/canvas-drop/embed?t=${token}`;

  it('accepts an entry address of a page', () => {
    expect(isCanvasEmbedUrl(entry)).toBe(true);
  });

  it.each([
    ['plain http', entry.replace('https:', 'http:')],
    ['a bare host', `https://localhost/.well-known/canvas-drop/embed?t=${token}`],
    ['credentials', entry.replace('https://', 'https://u:p@')],
    ['a port', entry.replace('.page/', '.page:8443/')],
    ['another path', entry.replace('/embed?', '/embedx?')],
    ['an extra parameter', `${entry}&next=x`],
    ['a fragment', `${entry}#x`],
    ['a session token', entry.replace('cdl1.', 'cds1.')],
    ['not a URL', 'nope'],
    ['another site', `https://ma-page.evil.example/.well-known/canvas-drop/embed?t=${token}`],
    ['the base host itself', `https://yvonnickfrin.page/.well-known/canvas-drop/embed?t=${token}`],
    ['two labels', `https://a.b.yvonnickfrin.page/.well-known/canvas-drop/embed?t=${token}`],
    [
      'a look-alike host',
      `https://ma-page.yvonnickfrin.page.evil.example/.well-known/canvas-drop/embed?t=${token}`,
    ],
  ])('refuses %s', (_label, url) => {
    expect(isCanvasEmbedUrl(url)).toBe(false);
  });
});

/** Fork (snotra): another canvas-drop instance (an acceptance run, a local test) has its own host. */
describe('another canvas-drop host', () => {
  const token = 'cdl1.eyJjIjoiYWJjIn0.c2lnbmF0dXJl';
  const entry = `https://ma-page.cd.localhost/.well-known/canvas-drop/embed?t=${token}`;

  it('accepts the entry address of a page on the host it is given', () => {
    expect(isCanvasEmbedUrl(entry, 'cd.localhost')).toBe(true);
  });

  it('keeps every other check on that host', () => {
    expect(isCanvasEmbedUrl(entry, 'yvonnickfrin.page')).toBe(false);
    expect(isCanvasEmbedUrl(entry)).toBe(false);
    expect(isCanvasEmbedUrl(`${entry}#x`, 'cd.localhost')).toBe(false);
    expect(isCanvasEmbedUrl(entry.replace('ma-page.', 'a.ma-page.'), 'cd.localhost')).toBe(false);
    expect(
      isCanvasEmbedUrl(
        `https://cd.localhost/.well-known/canvas-drop/embed?t=${token}`,
        'cd.localhost',
      ),
    ).toBe(false);
  });

  it('reads the page address of a tool answer on that host', () => {
    expect(
      readCanvasPage({
        name: 'deploy_canvas_mcp_canvas-drop',
        args: { id: 'cnv_1' },
        output: JSON.stringify({ url: 'https://ma-page.cd.localhost/' }),
        baseHost: 'cd.localhost',
      }),
    ).toEqual({ canvasId: 'cnv_1', url: 'https://ma-page.cd.localhost/', autoOpen: true });
  });

  it.each(['yvonnickfrin.page', 'cd.localhost', 'a-b.example.com'])(
    'takes %s as a host',
    (host) => {
      expect(readPageBaseHost(host)).toBe(host);
    },
  );

  it.each([
    ['a single label, which would take every site under it', 'page'],
    ['localhost', 'localhost'],
    ['an empty label', 'a..page'],
    ['a port', 'cd.localhost:8443'],
    ['a path', 'cd.localhost/x'],
    ['upper case', 'Cd.Localhost'],
    ['a number', 42],
    ['nothing', undefined],
  ])('refuses %s as a host', (_label, host) => {
    expect(readPageBaseHost(host)).toBeNull();
  });
});

describe('the panel for a canvas-drop page', () => {
  it('offers the preview only, never a code tab', () => {
    expect(isPreviewOnlyArtifact(CANVAS_PAGE_ARTIFACT_TYPE)).toBe(true);
  });
});

describe('a link to a canvas-drop page in a reply', () => {
  const page = (canvasId: string, url: string | null) => ({
    id: canvasPageArtifactId(canvasId),
    type: CANVAS_PAGE_ARTIFACT_TYPE,
    title: canvasId,
    content: JSON.stringify({ canvasId, url }),
  });
  const known = {
    [canvasPageArtifactId('cnv_1')]: page('cnv_1', 'https://the-infusion.yvonnickfrin.page/'),
    'other-artifact': { id: 'other-artifact', type: 'text/html', content: '<p>hi</p>' },
  };

  it('finds the page a card of the conversation registered, by its host', () => {
    expect(findCanvasPageArtifactId('https://the-infusion.yvonnickfrin.page/', known)).toBe(
      'canvas-page-cnv_1',
    );
    expect(findCanvasPageArtifactId('https://the-infusion.yvonnickfrin.page', known)).toBe(
      'canvas-page-cnv_1',
    );
    expect(findCanvasPageArtifactId('https://the-infusion.yvonnickfrin.page/notes', known)).toBe(
      'canvas-page-cnv_1',
    );
  });

  it('finds nothing for a page on the host that no card registered', () => {
    expect(findCanvasPageArtifactId('https://autre-page.yvonnickfrin.page/', known)).toBeNull();
    expect(findCanvasPageArtifactId('https://the-infusion.yvonnickfrin.page/', null)).toBeNull();
  });

  it('finds nothing for an address off the page host', () => {
    for (const href of [
      'https://example.com/',
      'http://the-infusion.yvonnickfrin.page/',
      'https://the-infusion.yvonnickfrin.page:8443/',
      'https://yvonnickfrin.page/',
      'https://a.the-infusion.yvonnickfrin.page/',
      'not a url',
    ]) {
      expect(findCanvasPageArtifactId(href, known)).toBeNull();
    }
  });

  it('only trusts an artifact whose id is the card id of its page', () => {
    const forged = {
      'canvas-page-cnv_9': {
        ...page('cnv_1', 'https://the-infusion.yvonnickfrin.page/'),
        id: 'canvas-page-cnv_9',
      },
      'canvas-page-cnv_2': page('cnv_2', null),
    };
    expect(findCanvasPageArtifactId('https://the-infusion.yvonnickfrin.page/', forged)).toBeNull();
  });

  it('opens the newest of two pages that had the same host', () => {
    const renamed = {
      'canvas-page-cnv_old': {
        ...page('cnv_old', 'https://the-infusion.yvonnickfrin.page/'),
        lastUpdateTime: 1,
      },
      'canvas-page-cnv_new': {
        ...page('cnv_new', 'https://the-infusion.yvonnickfrin.page/'),
        lastUpdateTime: 2,
      },
    };
    expect(findCanvasPageArtifactId('https://the-infusion.yvonnickfrin.page/', renamed)).toBe(
      'canvas-page-cnv_new',
    );
  });

  it('reads the page host it is given', () => {
    const other = {
      [canvasPageArtifactId('cnv_1')]: page('cnv_1', 'https://the-infusion.pages.example.org/'),
    };
    expect(
      findCanvasPageArtifactId(
        'https://the-infusion.pages.example.org/',
        other,
        'pages.example.org',
      ),
    ).toBe('canvas-page-cnv_1');
    expect(findCanvasPageArtifactId('https://the-infusion.pages.example.org/', other)).toBeNull();
  });
});

describe('the answer of the server for a page published elsewhere', () => {
  const LINK = 'https://jardin.yvonnickfrin.page/notes';

  it('keeps the canvas id and the page address of the link', () => {
    expect(
      readResolvedCanvasPage({ canvasId: 'cnv_7', url: 'https://jardin.yvonnickfrin.page/' }, LINK),
    ).toEqual({ canvasId: 'cnv_7', url: 'https://jardin.yvonnickfrin.page/' });
  });

  it('refuses an answer about another page, another host, or without a valid id', () => {
    for (const answer of [
      { canvasId: 'cnv_7', url: 'https://autre.yvonnickfrin.page/' },
      { canvasId: 'cnv_7', url: 'https://jardin.evil.example/' },
      { canvasId: '../admin', url: 'https://jardin.yvonnickfrin.page/' },
      { canvasId: 'cnv_7' },
      null,
      'cnv_7',
    ]) {
      expect(readResolvedCanvasPage(answer, LINK)).toBeNull();
    }
  });

  it('reads the page host it is given', () => {
    expect(
      readResolvedCanvasPage(
        { canvasId: 'cnv_7', url: 'https://jardin.pages.example.org/' },
        'https://jardin.pages.example.org/',
        'pages.example.org',
      ),
    ).toEqual({ canvasId: 'cnv_7', url: 'https://jardin.pages.example.org/' });
  });
});
