import { memorySchema, DEFAULT_MEMORY_MAX_TOOL_RESULT_CHARS } from './config';

describe('memorySchema maxToolResultChars', () => {
  it('defaults to 2000 characters', () => {
    expect(DEFAULT_MEMORY_MAX_TOOL_RESULT_CHARS).toBe(2000);
    expect(memorySchema.parse({}).maxToolResultChars).toBe(2000);
  });

  it('keeps a configured positive integer', () => {
    expect(memorySchema.parse({ maxToolResultChars: 500 }).maxToolResultChars).toBe(500);
  });

  it('rejects a value that is not a positive integer', () => {
    expect(memorySchema.safeParse({ maxToolResultChars: 0 }).success).toBe(false);
    expect(memorySchema.safeParse({ maxToolResultChars: 1.5 }).success).toBe(false);
  });
});
