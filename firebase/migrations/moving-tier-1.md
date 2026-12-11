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

## Moving dispatch follow-up

Deploy the updated `updateMovingBooking` callable, the new `saveMovingAsset` and `assignMovingCrew` callables, and the updated Firestore rules and indexes before shipping the staff build. These additions require no customer data migration. Keep the mover portal under `/driver/moving/` on the staff host. The customer-only build omits it.

- A driver administrator manages individual vehicles and equipment in Moving Operations. Dispatch can assign up to six approved driver accounts, one vehicle when needed, and up to twelve equipment units to a confirmed move.
- An assignment reserves each selected resource for the moving date in Alberta. Completion and cancellation release those reservations. Assignments can be changed before a move starts. Starting a move also checks for an active ride or move before marking crew and equipment busy.
- Assigned movers see operational details and can start the move on its scheduled day and mark it complete. Dispatch can handle exceptions. The portal removes addresses, stops, and instructions from its job history when a move closes. Customer records remain accessible only under their existing permissions.
- Smoke-test the staff build with an administrator, a dispatcher, an assigned approved driver, and another approved driver. Verify assignment conflicts, status updates and the independent customer history before enabling live operations.
