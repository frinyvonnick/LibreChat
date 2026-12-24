import {
  APP_MOVE_COOLDOWN_MS,
  adaptBridge,
  answerDisplayModeRequest,
  availableDisplayModes,
  containerDimensions,
  displayModeOf,
  hasRecentGesture,
} from './mcpAppDisplay';
import type { MCPAppSurface } from './mcpAppDisplay';

const now = (task: () => void) => task();
const gesture = { gesture: true, sinceLastMoveMs: Infinity };

describe('display mode of an MCP App view (fork snotra)', () => {
  it('is inline in the thread and fullscreen in the pane', () => {
    expect(displayModeOf({ inPane: false })).toBe('inline');
    expect(displayModeOf({ inPane: true })).toBe('fullscreen');
  });

  it('offers the other mode only where the view can change place', () => {
    const move = () => undefined;
    expect(availableDisplayModes({ inPane: false, move })).toEqual(['inline', 'fullscreen']);
    expect(availableDisplayModes({ inPane: true, move })).toEqual(['inline', 'fullscreen']);
    expect(availableDisplayModes({ inPane: false })).toEqual(['inline']);
    expect(availableDisplayModes({ inPane: true })).toEqual(['fullscreen']);
  });

  it('moves a thread view that asks for fullscreen to the pane, after answering', () => {
    const move = jest.fn();
    const scheduled: Array<() => void> = [];
    expect(
      answerDisplayModeRequest('fullscreen', { inPane: false, move }, gesture, (task) =>
        scheduled.push(task),
      ),
    ).toBe('fullscreen');
    expect(move).not.toHaveBeenCalled();
    scheduled.forEach((task) => task());
    expect(move).toHaveBeenCalledTimes(1);
  });

  it('brings a pane view that asks for inline back to the thread, even without a gesture', () => {
    const move = jest.fn();
    expect(
      answerDisplayModeRequest(
        'inline',
        { inPane: true, move },
        { gesture: false, sinceLastMoveMs: Infinity },
        now,
      ),
    ).toBe('inline');
    expect(move).toHaveBeenCalledTimes(1);
  });

  it('answers the current mode, and moves nothing, for a mode it cannot give', () => {
    const move = jest.fn();
    expect(answerDisplayModeRequest('fullscreen', { inPane: false }, gesture, now)).toBe('inline');
    expect(answerDisplayModeRequest('pip', { inPane: false, move }, gesture, now)).toBe('inline');
    expect(answerDisplayModeRequest('inline', { inPane: false, move }, gesture, now)).toBe(
      'inline',
    );
    expect(answerDisplayModeRequest('fullscreen', { inPane: true, move }, gesture, now)).toBe(
      'fullscreen',
    );
    expect(move).not.toHaveBeenCalled();
  });

  it('refuses fullscreen to an App the person did not just touch', () => {
    const move = jest.fn();
    expect(
      answerDisplayModeRequest(
        'fullscreen',
        { inPane: false, move },
        { gesture: false, sinceLastMoveMs: Infinity },
        now,
      ),
    ).toBe('inline');
    expect(move).not.toHaveBeenCalled();
  });

  it('refuses fullscreen right after an App moved, so no round trip can loop', () => {
    const move = jest.fn();
    const soon = { gesture: true, sinceLastMoveMs: APP_MOVE_COOLDOWN_MS - 1 };
    expect(answerDisplayModeRequest('fullscreen', { inPane: false, move }, soon, now)).toBe(
      'inline',
    );
    expect(move).not.toHaveBeenCalled();
  });

  it('brings a pane view back to the thread at once, even right after it moved', () => {
    const move = jest.fn();
    const soon = { gesture: false, sinceLastMoveMs: 0 };
    expect(answerDisplayModeRequest('inline', { inPane: true, move }, soon, now)).toBe('inline');
    expect(move).toHaveBeenCalledTimes(1);
  });

  it('gives a pane view its height, and a thread view only a ceiling', () => {
    const rect = { width: 812.4, height: 640.6 };
    expect(containerDimensions(rect, { inPane: true }, 2000)).toEqual({ width: 812, height: 641 });
    expect(containerDimensions(rect, { inPane: false }, 2000)).toEqual({
      width: 812,
      maxHeight: 2000,
    });
  });
});

describe('a gesture in the App frame (fork snotra)', () => {
  const frame = document.createElement('iframe');
  const other = document.createElement('button');

  it('needs the focus in the frame', () => {
    expect(hasRecentGesture(frame, { activeElement: other, activationActive: true })).toBe(false);
  });

  it('is the browser activation the click in the frame gave', () => {
    expect(hasRecentGesture(frame, { activeElement: frame, activationActive: true })).toBe(true);
  });

  it('refuses a focus the App gave itself, without activation', () => {
    expect(hasRecentGesture(frame, { activeElement: frame, activationActive: false })).toBe(false);
  });
});

class FakeBridge {
  sent: unknown[] = [];
  changes: unknown[] = [];
  closed = false;
  listeners = new Map<string, Array<() => void>>();
  onrequestdisplaymode?: (params: { mode: string }) => Promise<{ mode: string }>;
  setHostContext(context: unknown) {
    this.changes.push(context);
  }

  sendHostContextChange(params: unknown) {
    this.sent.push(params);
  }

  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  emit(type: string) {
    (this.listeners.get(type) ?? []).forEach((listener) => listener());
  }

  close() {
    this.closed = true;
  }
}

describe('adaptBridge (fork snotra)', () => {
  const rect = { width: 700, height: 900 };
  const mount = (surface: MCPAppSurface) => {
    const iframe = document.createElement('iframe');
    iframe.getBoundingClientRect = () => ({ ...rect }) as DOMRect;
    document.body.appendChild(iframe);
    const bridge = new FakeBridge();
    const hostContext: Record<string, unknown> = {
      displayMode: 'inline',
      availableDisplayModes: ['inline'],
      containerDimensions: { width: 700, maxHeight: 4000 },
    };
    adaptBridge(bridge as never, iframe, hostContext, 4000, () => surface);
    return { bridge, hostContext, iframe };
  };

  it('announces the pane as fullscreen from the first context, with its height', () => {
    const { hostContext } = mount({ inPane: true, move: jest.fn() });
    expect(hostContext.displayMode).toBe('fullscreen');
    expect(hostContext.availableDisplayModes).toEqual(['inline', 'fullscreen']);
    expect(hostContext.containerDimensions).toEqual({ width: 700, height: 900 });
  });

  it('keeps every later context it sends adapted', () => {
    const { bridge } = mount({ inPane: true });
    bridge.setHostContext({ theme: 'dark', containerDimensions: { width: 700, maxHeight: 4000 } });
    expect(bridge.changes).toEqual([
      expect.objectContaining({
        theme: 'dark',
        displayMode: 'fullscreen',
        containerDimensions: { width: 700, height: 900 },
      }),
    ]);
  });

  it('tells a pane App it is fullscreen once it is up', () => {
    const { bridge } = mount({ inPane: true });
    bridge.emit('initialized');
    expect(bridge.sent).toEqual([{ displayMode: 'fullscreen' }]);
  });

  it('answers a request for fullscreen without a gesture with the mode the view keeps', async () => {
    const move = jest.fn();
    const { bridge } = mount({ inPane: false, move });
    await expect(bridge.onrequestdisplaymode?.({ mode: 'fullscreen' })).resolves.toEqual({
      mode: 'inline',
    });
    expect(move).not.toHaveBeenCalled();
  });

  it('lets go of the page when the bridge closes', () => {
    const { bridge } = mount({ inPane: true });
    bridge.close();
    expect(bridge.closed).toBe(true);
  });
});
