import i18n, {
  __resetLocaleForTests,
  __setLocaleLoaderForTests,
  changeLanguageSafely,
  initializeI18n,
} from '../i18n';

jest.mock('./en.json', () => ({ com_snotra_probe: 'probe in English' }));
jest.mock('./fr.json', () => ({ com_snotra_probe: 'sonde en français' }));

/** The probe key lives only in the mocked files above, so the typed keys do not know it. */
const PROBE_KEY = 'com_snotra_probe' as never;

/** The fork's strings live in `locales/snotra/<locale>.json`, merged over upstream's at load. */
describe('snotra translations', () => {
  beforeAll(async () => {
    await initializeI18n();
  });

  afterEach(async () => {
    await changeLanguageSafely('en');
  });

  it('serves a fork string in English from the start', () => {
    expect(i18n.t(PROBE_KEY)).toBe('probe in English');
  });

  it('serves a fork string in French once French is loaded', async () => {
    __resetLocaleForTests('fr');
    const restore = __setLocaleLoaderForTests('fr', async () => ({
      default: { com_ui_examples: 'Exemples' },
    }));
    try {
      await changeLanguageSafely('fr');
      expect(i18n.t(PROBE_KEY)).toBe('sonde en français');
      expect(i18n.t('com_ui_examples')).toBe('Exemples');
    } finally {
      restore();
    }
  });
});
