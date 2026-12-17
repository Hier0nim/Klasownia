import * as v from "valibot";

const publicId = v.pipe(v.string(), v.uuid(), v.notValue("00000000-0000-0000-0000-000000000000"));

/** Resolve against the installed directory, never the API origin or a hard-coded root. */
export function invitationUrl(id: string, page: string) {
  const url = new URL("./", page);
  url.hash = `/dolacz/${v.parse(publicId, id)}`;
  return url.href;
}

/** Accept only our canonical QR payload. Never follow an arbitrary scanned URL. */
export function invitationFromUrl(value: string, page: string) {
  const id = value.split("#/dolacz/")[1];
  if (v.is(publicId, id) && value === invitationUrl(id, page)) return id;
}
