import { snotraConfigSchema } from './config';

/** Fork (snotra): `snotra.shutdown.generationGraceMs` of librechat.yaml. */
describe('snotra.shutdown of librechat.yaml', () => {
  it('reads the generation grace in milliseconds', () => {
    const parsed = snotraConfigSchema.parse({ shutdown: { generationGraceMs: 30_000 } });
    expect(parsed.shutdown?.generationGraceMs).toBe(30_000);
  });

  it('defaults the grace to 0, the upstream behaviour', () => {
    expect(snotraConfigSchema.parse({ shutdown: {} }).shutdown?.generationGraceMs).toBe(0);
  });

  it.each([[-1], [1.5], [60_000], ['30000']])(
    'refuses %p instead of falling back to a default',
    (generationGraceMs) => {
      const result = snotraConfigSchema.safeParse({ shutdown: { generationGraceMs } });
      expect(result.success).toBe(false);
    },
  );
});
