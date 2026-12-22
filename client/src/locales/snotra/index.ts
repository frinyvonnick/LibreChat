import type { TranslationResource } from '../i18n';
import snotraTranslationEn from './en.json';

/**
 * Fork (snotra): the fork's own strings, kept out of upstream's translation files so an upgrade
 * never meets them there. `i18n.ts` merges them over upstream's: English at start, another
 * locale when it loads. A locale with no file here gets none.
 */
export { snotraTranslationEn };

const snotraLocaleLoaders: Partial<
  Record<string, () => Promise<{ default: TranslationResource }>>
> = {
  fr: () => import('./fr.json'),
};

export async function loadSnotraTranslation(locale: string): Promise<TranslationResource> {
  const loader = snotraLocaleLoaders[locale];
  if (!loader) {
    return {};
  }
  return (await loader()).default;
}
