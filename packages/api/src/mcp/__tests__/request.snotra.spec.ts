import { createMCPRuntimeRequestBody } from '../request';

describe('Snotra: the machine a turn names', () => {
  it('carries the machine the panel names, so a device relay can route the gesture to it', () => {
    expect(
      createMCPRuntimeRequestBody({
        messageId: 'response-1',
        conversationId: 'conversation-1',
        deviceName: 'mac',
      }),
    ).toEqual({ messageId: 'response-1', conversationId: 'conversation-1', deviceName: 'mac' });
  });

  it.each([['pc:other-account'], [''], ['a'.repeat(33)], [42], [{ name: 'mac' }]])(
    'drops a machine name outside the device pattern (%p)',
    (deviceName) => {
      expect(
        createMCPRuntimeRequestBody({
          messageId: 'response-1',
          conversationId: 'conversation-1',
          deviceName,
        }),
      ).toEqual({ messageId: 'response-1', conversationId: 'conversation-1' });
    },
  );
});
