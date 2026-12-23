const fs = require('fs');
const path = require('path');

/**
 * Fork (snotra): the embed-link and resolve-page routes are retired with the page card; the
 * canvas-drop MCP App frames its pages through its own sandbox origin.
 */
describe('canvas-drop routes', () => {
  const source = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');

  it('mounts nothing under /api/canvas-drop', () => {
    expect(source).not.toContain('/api/canvas-drop');
    expect(fs.existsSync(path.join(__dirname, 'routes', 'canvasDropEmbed.js'))).toBe(false);
  });
});
