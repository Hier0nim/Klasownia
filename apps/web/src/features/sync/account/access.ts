import * as v from "valibot";
import { csrf, current, post, request } from "../transport/http.ts";
import type { Enrollment } from "../replica/commands.ts";
import { uuid } from "../replica/rows.ts";

/** A recovery key is a single-use credential, not an offline teaching backup. */
export async function useKey(file: File, begin: () => boolean) {
  if (file.size !== 76 || !/^KLASOWNIA-1:[A-F0-9]{64}$/.test(await file.text()))
    throw new Error("Invalid recovery key");
  if (!begin()) return false;
  await request("auth/recovery/use", {
    method: "POST",
    body: file,
    headers: { "X-CSRF-Token": await csrf(), "Content-Type": "application/octet-stream" },
  });
  return true;
}
export async function downloadKey(scope: Enrollment) {
  const response = await post("auth/recovery/generate");
  const blob = await response.blob();
  if (!current(scope) || blob.size !== 76 || blob.type !== "application/octet-stream")
    throw new Error("Invalid recovery response");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "klasownia.key";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export async function emailChallenge(email: string, link: boolean) {
  const response = await post(
    "auth/email/request",
    JSON.stringify({ email, purpose: link ? "link" : "sign-in" }),
  );
  return v.parse(v.object({ id: uuid, expiresUtc: v.string() }), await response.json());
}
export async function revoke(id: string) {
  await request(`auth/devices/${v.parse(uuid, id)}`, {
    method: "DELETE",
    headers: { "X-CSRF-Token": await csrf() },
  });
}

/** Change the shared device label. The server treats a blank name as unnamed. */
export async function renameDevice(id: string, name: string) {
  await post(`auth/devices/${v.parse(uuid, id)}/name`, JSON.stringify({ name }));
}
