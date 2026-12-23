import {
  VIEW_SANDBOX,
  DEDICATED_VIEW_SANDBOX,
  appSandboxBase,
  appViewSandbox,
} from '../mcpAppSandboxes';

const SHARED = 'https://sandbox.example.com/api/mcp/sandbox';
const CANVAS = 'https://canvas-drop.sandbox.example.com/api/mcp/sandbox';
const dedicated = { 'canvas-drop': CANVAS };

describe('appSandboxBase', () => {
  it('loads the Apps of a server with a dedicated sandbox from it', () => {
    expect(appSandboxBase('canvas-drop', SHARED, dedicated)).toBe(CANVAS);
  });

  it('keeps the shared sandbox for every other server', () => {
    expect(appSandboxBase('other', SHARED, dedicated)).toBe(SHARED);
    expect(appSandboxBase(undefined, SHARED, dedicated)).toBe(SHARED);
    expect(appSandboxBase('canvas-drop', SHARED, undefined)).toBe(SHARED);
  });

  it('keeps the shared value as given, absent included, so the build-time default still applies', () => {
    expect(appSandboxBase('other', undefined, dedicated)).toBeUndefined();
  });

  it('ignores an entry that is not a string or a server name inherited from Object', () => {
    expect(appSandboxBase('canvas-drop', SHARED, { 'canvas-drop': 42 })).toBe(SHARED);
    expect(appSandboxBase('toString', SHARED, dedicated)).toBe(SHARED);
    expect(appSandboxBase('canvas-drop', SHARED, 'oops')).toBe(SHARED);
  });
});

describe('appViewSandbox', () => {
  it('asks for an origin only for a server with a dedicated sandbox', () => {
    expect(appViewSandbox('canvas-drop', dedicated)).toBe(DEDICATED_VIEW_SANDBOX);
    expect(DEDICATED_VIEW_SANDBOX).toBe('allow-scripts allow-forms allow-same-origin');
  });

  it('keeps the upstream opaque View for every other server', () => {
    expect(appViewSandbox('other', dedicated)).toBe(VIEW_SANDBOX);
    expect(appViewSandbox(undefined, dedicated)).toBe(VIEW_SANDBOX);
    expect(appViewSandbox('canvas-drop', undefined)).toBe(VIEW_SANDBOX);
    expect(VIEW_SANDBOX).toBe('allow-scripts allow-forms');
  });
});
