// bcrypt only considers the first 72 UTF-8 bytes. Reject truncation rather than
// accepting two visibly different passwords as the same credential.
export const ADMIN_PASSWORD_ERROR = "Password must be at least 12 characters and at most 72 UTF-8 bytes.";
export function validAdminPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && new TextEncoder().encode(value).length <= 72;
}
