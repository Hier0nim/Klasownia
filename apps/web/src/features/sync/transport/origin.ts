const local = /^https:\/\/localhost:\d+$/;

/** An empty origin disables both sign-in controls and sync requests. */
export function syncApiOrigin(web: string, configured: string | undefined, production: boolean) {
  if (production && web === "https://klasownia.pl" && configured === "https://api.klasownia.pl")
    return configured;
  return configured && local.test(web) && local.test(configured) ? configured : "";
}
