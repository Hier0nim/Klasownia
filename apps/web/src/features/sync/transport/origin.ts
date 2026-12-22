const local = /^https:\/\/localhost(?::\d+)?$/;

/** Only HTTPS localhost tests can override the local development proxy. */
export function syncApiOrigin(web: string, configured?: string) {
  if (web === "https://klasownia.pl") return "https://api.klasownia.pl";
  if (!local.test(web)) return "";
  return configured && local.test(configured) ? configured : web;
}
