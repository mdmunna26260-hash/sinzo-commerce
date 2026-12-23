/* Temporary containment: no existing phone or email has a verified-ownership
   marker, including accounts created before this pause. Do NOT re-enable by
   changing this constant alone: add ownership verification, migrate/review old
   accounts, and invalidate pre-pause sessions before restoring access. */
export const CUSTOMER_ACCOUNTS_PAUSED: boolean = true;
export const CUSTOMER_ACCOUNTS_PAUSED_MESSAGE = "Customer sign in and account creation are temporarily unavailable while we improve account security. Guest checkout and order tracking remain available.";
