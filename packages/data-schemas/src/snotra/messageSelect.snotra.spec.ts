/**
 * Fork (snotra): a turn's stored context (`metadata.dynamicContext`, memories and file paths) only
 * serves the next model request; the messages read for the browser or an export leave it out.
 */
import mongoose from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { IMessage } from '..';
import { createMessageMethods, CLIENT_MESSAGE_SELECT } from '../methods/message';
import { createModels } from '../models';

let mongoServer: InstanceType<typeof MongoMemoryServer>;
let Message: mongoose.Model<IMessage>;
let getMessages: ReturnType<typeof createMessageMethods>['getMessages'];

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  Object.assign(mongoose.models, createModels(mongoose));
  Message = mongoose.models.Message;
  getMessages = createMessageMethods(mongoose).getMessages;
  await mongoose.connect(mongoServer.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer?.stop();
});

it("leaves a turn's stored context out of the messages read for the browser", async () => {
  const conversationId = uuidv4();
  await Message.create({
    messageId: 'response',
    conversationId,
    user: 'user123',
    isCreatedByUser: false,
    sender: 'Agent',
    text: 'visible text',
    metadata: { usage: { input: 10, output: 20 }, dynamicContext: '<system_context>x' },
  });

  const [message] = await getMessages({ conversationId, user: 'user123' }, CLIENT_MESSAGE_SELECT);
  const [stored] = await getMessages({ conversationId, user: 'user123' });

  const metadata = message.metadata as Record<string, unknown>;
  expect(metadata.usage).toBeDefined();
  expect(metadata.dynamicContext).toBeUndefined();
  expect((stored.metadata as Record<string, unknown>).dynamicContext).toBe('<system_context>x');
});
