const FALLBACK_LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  hi: 'Hindi',
  es: 'Spanish',
  fr: 'French',
  ta: 'Tamil',
  te: 'Telugu',
  bn: 'Bengali',
  ar: 'Arabic',
  pt: 'Portuguese',
  ja: 'Japanese',
  ko: 'Korean',
  de: 'German',
  it: 'Italian',
  zh: 'Chinese',
  cn: 'Cantonese',
  ru: 'Russian',
  tr: 'Turkish',
  th: 'Thai',
  id: 'Indonesian',
  vi: 'Vietnamese',
  pl: 'Polish',
  nl: 'Dutch',
  sv: 'Swedish',
  da: 'Danish',
  no: 'Norwegian',
  fi: 'Finnish',
  el: 'Greek',
  he: 'Hebrew',
  fa: 'Persian',
  uk: 'Ukrainian',
  ml: 'Malayalam',
  kn: 'Kannada',
  mr: 'Marathi',
  pa: 'Punjabi',
};

export function formatLanguageName(isoCode: string | null | undefined): string | null {
  const normalized = isoCode?.trim().toLowerCase();
  if (!normalized) return null;
  if (FALLBACK_LANGUAGE_NAMES[normalized]) {
    return FALLBACK_LANGUAGE_NAMES[normalized];
  }
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      const display = new Intl.DisplayNames(['en'], { type: 'language' }).of(normalized);
      if (display && display.toLowerCase() !== normalized) {
        return display;
      }
    }
  } catch {
    // Ignore Intl errors on unusual TMDB codes
  }
  return normalized.toUpperCase();
}
