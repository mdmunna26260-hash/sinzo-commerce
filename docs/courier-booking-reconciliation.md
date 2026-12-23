# Reconciling a Steadfast booking with an uncertain result

Single and bulk bookings acquire the same unique database claim before contacting Steadfast.
A timeout, unexpected API response, process crash, or database error after dispatch can leave
an order claimed without a consignment ID. The claim is deliberately not automatically
expired: Steadfast may have accepted the invoice even if the response was lost.

1. Stop all retry attempts for this order. Make sure the original request has finished and
   no booking worker is still running. Wait for the courier timeout and any related server
   activity to finish; consult server logs if necessary.
2. The claim's `account` value identifies the merchant slot (`primary` = Account 1,
   `secondary` = Account 2, `tertiary` = Account 3). Old claims without an account are Account 1. Search that
   Steadfast merchant portal for the **order code/invoice**, and confirm the
   result with Steadfast if necessary. Do not rely solely on a transient API failure or
   an absent response from this application.
3. If a consignment exists, reconcile its ID and status with the order using a controlled
   database/admin procedure; do not submit a new booking. Keep the claim and its account
   value in place: tracking uses it to select credentials.
4. Only if Steadfast confirms **no** consignment was created, and all original attempts
   are definitely finished, a database administrator can remove the exact Setting key
   `security.courier-booking.<numeric order id>` in a backed-up database, then retry once.
   Never delete claims in bulk or clear a claim while a request could still be in flight.

The claim uses the existing Setting table's unique key and requires no schema change.
A successful booking keeps its claim, including if its order is later edited. The claim
protects against concurrent booking requests; it does not lock unrelated manual status or
payment edits during the external API call. Operators should avoid changing an order while
booking it and verify the order details before submission.

Account slots are stable identities, not interchangeable profiles. Do not replace a slot
with credentials for a different merchant, even after booking: existing parcel tracking
uses the original slot. Rotating keys for the *same* merchant is fine. Back up the Setting
table along with orders; a missing or damaged Account 2 or Account 3 claim requires reconciliation,
not an automatic fallback to Account 1. The existing free fraud check still uses its own
separately configured merchant web login and does not switch with the booking account.
