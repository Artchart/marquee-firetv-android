export function isTvEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__MARQUEE_IS_TV__ === true) return true;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (
    /\b(AFT[A-Z0-9]*|FireTV|Android TV|GoogleTV|SMART-TV|SmartTV|BRAVIA|MIBOX|SHIELD|TPM\d+)\b/i.test(
      ua
    )
  ) {
    return true;
  }
  return /\bAndroid\b/i.test(ua) && !/\bMobile\b/i.test(ua) && /\bTV\b/i.test(ua);
}

export function syncTvDeviceAttribute(): boolean {
  if (typeof document === 'undefined') return false;
  const isTv = isTvEnvironment();
  if (isTv) {
    document.documentElement.setAttribute('data-tv-device', 'true');
  } else {
    document.documentElement.removeAttribute('data-tv-device');
  }
  return isTv;
}
