import i18n, {
  __resetLocaleForTests,
  __setLocaleLoaderForTests,
  changeLanguageSafely,
  initializeI18n,
} from '../i18n';

/**
 * Fork (snotra): upstream's French file lacks the refusal of an unsupported project file, so the
 * French interface fell back to English (QA of 24/12, test G2, bug B17). The fork's French file
 * carries it; upstream's French file is stubbed empty so only the fork's string can answer.
 */
describe('project file refusal in French (snotra)', () => {
  beforeAll(async () => {
    await initializeI18n();
  });

  afterEach(async () => {
    await changeLanguageSafely('en');
  });

  it('says in French that a project file type is not supported', async () => {
    __resetLocaleForTests('fr');
    const restore = __setLocaleLoaderForTests('fr', async () => ({ default: {} }));
    try {
      await changeLanguageSafely('fr');
      expect(i18n.t('com_ui_project_file_type_unsupported')).toBe(
        'Les fichiers d’un projet passent par la recherche de fichiers, qui ne lit que les fichiers texte et les documents.',
      );
    } finally {
      restore();
    }
  });
});
