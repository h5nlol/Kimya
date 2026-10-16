import en from './en.json';
import ar from './ar.json';

export type Lang = 'en' | 'ar';
export type Key = keyof typeof en;

const TABLES: Record<Lang, Record<string, string>> = { en, ar };

/** Look up a tutorial string. Placeholders like {formula} are filled by the caller (see `rich` in Tutorial.tsx). */
export function t(key: Key, lang: Lang): string {
  return TABLES[lang][key] ?? en[key];
}
