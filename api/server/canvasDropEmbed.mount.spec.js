const fs = require('fs');
const path = require('path');

/** Fork (snotra) L1: the embed-link route is mounted, and before the API 404 handler. */
describe('canvas-drop embed-link mount', () => {
  const source = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');

  it('mounts the route under /api/canvas-drop before the API 404 handler', () => {
    const mountIndex = source.indexOf(
      "app.use('/api/canvas-drop', require('./routes/canvasDropEmbed'));",
    );
    const notFoundIndex = source.indexOf("app.use('/api', apiNotFound);");

    expect(mountIndex).toBeGreaterThan(-1);
    expect(mountIndex).toBeLessThan(notFoundIndex);
  });
});
