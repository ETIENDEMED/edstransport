# Moving & Logistics Tier 1 rollout

This release extends the existing Firebase project. It keeps current accounts and preserves previously saved moving requests.

## Apply

1. Review the project ID and deploy the added Firestore rules and indexes and the moving document Storage rules. The existing moving requests customer/date index is reused.
2. Deploy `submitMovingBooking`, `updateMovingBooking`, `saveMovingCatalog`, and `requestMovingSupport` in Montréal. Keep `requestMove` available to older clients.
3. Deploy the website and Flutter build. Set the existing public Firebase web config on the intended host and authorize that domain in Firebase Authentication. Configure Firebase Storage CORS for that web origin and enable the Firebase Storage service account’s Firestore rules access.
4. Enable the existing `newMovingRequestAlerts` function and its `EDS_BOOKING_ALERTS` secret where dispatch notifications are configured.
5. Use a dispatcher account to review a request and a customer account to verify history. Use a `driverAdmin` account to edit categories, service areas, postal codes, add-ons, and long-distance destinations at `/admin/moving/` on the private staff site.

Firebase creates collections on write. The first catalog edit saves the bundled defaults and the new setting together. Older requests need no backfill.

To create the default catalog before the first admin edit, run `node firebase/migrations/moving-tier-1.cjs up FIREBASE_PROJECT_ID` with application default credentials for the intended project. The script preserves an existing catalog. Use `down` with the same project ID to remove an unmodified catalog created by this seed. Administrator edits and moving requests stay in place.

| Firestore path | Purpose |
| --- | --- |
| `movingSettings/catalog` | Configurable categories, add-ons, service areas, and long-distance destinations |
| `movingRequests/{id}` | Bookings or quote requests linked to the existing Firebase customer ID |
| `movingRequests/{id}/stops/{position}` | Ordered additional stops saved with the request |
| `movingRequests/{id}/quotes/request` | Quote review and amount in CAD cents |
| `movingRequests/{id}/history/{event}` | Transactional status history |
| `movingRequests/{id}/support/{message}` | Owner-submitted support requests |
| `movingRequests/{id}/documents/{file}` | Metadata for authorized file downloads |
| `customers/{uid}/movingDrafts/{id}` | Customer-owned web and app drafts |

Firestore uses document references carried in paths and the existing customer UID. Server transactions check the parent and write child records together. Rules enforce access for the verified customer or authorized dispatch staff.

## Rollback

Redeploy the preceding web and Flutter revisions first. Revert the added Firestore and Storage rules and disable the four Tier 1 callables if needed. Keep the original `requestMove` endpoint, `movingRequests` rules and index. Preserve catalog, moving requests, drafts and supporting documents in place. No data deletion or backfill is needed to roll back.
