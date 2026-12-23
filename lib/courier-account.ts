/** Fixed slots: never repurpose a slot for a different merchant while parcels exist. */
export type CourierAccount = "primary" | "secondary" | "tertiary";
export function isCourierAccount(value: unknown): value is CourierAccount {
  return value === "primary" || value === "secondary" || value === "tertiary";
}
export function courierAccountLabel(account: CourierAccount): string {
  return account === "tertiary" ? "Account 3" : account === "secondary" ? "Account 2" : "Account 1";
}

/** Legacy claims predate account selection and were all booked on account 1. */
export function accountFromClaim(value: string | null | undefined): CourierAccount {
  if (value == null) return "primary";
  let claim: any;
  try { claim = JSON.parse(value); } catch { throw new Error("Invalid courier booking record; reconcile before tracking."); }
  if (!claim || typeof claim !== "object" || Array.isArray(claim)) throw new Error("Invalid courier booking record; reconcile before tracking.");
  if (!Object.prototype.hasOwnProperty.call(claim, "account")) return "primary";
  if (!isCourierAccount(claim.account)) throw new Error("Invalid courier account on booking; reconcile before tracking.");
  return claim.account;
}
