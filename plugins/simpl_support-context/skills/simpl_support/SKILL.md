---
name: simpl_support
description: |
  First-party in-app support chat (@simpl/support). Use when wiring customer
  support messaging in simpl_sales, the staff inbox in simpl_dashboard, applying
  the support schema migration, screenshot/context capture, or replacing Intercom.
  Triggers: "support chat", "in-app support", "Intercom replacement", "support inbox".
---

# simpl_support integration guide

## Installation

Vendor the built package into the host (Vercel cannot clone private git deps):

```bash
cd simpl_support && npm run build && bash scripts/sync-vendor.sh ../simpl_sales ../simpl_dashboard
```

```json
"@simpl/support": "file:./vendor/simpl-support"
```

Add `./vendor/simpl-support/dist/**/*.{js,mjs}` to Tailwind `content`.
Apply migrations 001 through 007 in order and expose the `support` schema in Supabase API settings.

## 90% usage

```tsx
import { SupportLauncher } from "@simpl/support/widget"
<SupportLauncher supabase={supabase} userId={user.id} notifyUrl="/api/support/notify" />
```

```tsx
import { SupportInbox } from "@simpl/support/inbox"
<SupportInbox supabase={supabase} staffUserId={user.id} initialThreadId={thread} />
// optional, per selected thread:
//   renderThreadPanel={({ thread, technicalContext }) => …}  right column (22rem)
//   renderThreadIdentity={(thread) => …}                      line under the title
//   onActiveThreadChange={(threadId) => …}                     e.g. sync ?thread=
//   staffNames={{ [userId]: name }}                            who threads are assigned to
//   onAssign={({ thread, assignTo, createLinearIssue }) => …} host assignment (Linear)
//   offerLinearIssue                                           "Linear issue" tick on assign
//   resolveUserNames={(userIds) => Promise<{ [userId]: name }>} live names in the list/title
```

`thread.customer_id` / `customer_name` are snapshots from thread creation (`customer_id` may come
from the client); hosts read the user's current customer from their own data.

```ts
import { createSupportNotifyRoute } from "@simpl/support/server"
export const POST = createSupportNotifyRoute({
  createServiceClient,
  getAuthenticatedUserId, // cookie session; must own the thread
  // notifySecret: optional Bearer for internal callers
  resendApiKey, notifyTo, notifyFrom, inboxBaseUrl,
})
```

Hosts should use `html2canvas-pro` (Tailwind v4 `oklch`) — not stock `html2canvas`.
Until `support` is in Exposed schemas, pass `SUPPORT_APP_BRIDGE` (default in widget/inbox).
Apply migrations `001`, `002` (app bridge), `003` (own-thread sender is user), `004` (sender
identity), `005` (assignment and Linear issue: assignee must be staff, `set_thread_linear_issue`,
customers lose direct INSERT/UPDATE on `support.thread`), `006` (idempotent staff replies,
pending reply views, attachment events). Keep the old three-argument send RPC available.
Control inbox selection with `threadId` and `onActiveThreadChange` for browser Back. Drafts
stay in memory by staff and thread. Use `listPendingReplies` for read-only staff counts.
The notify route emails only the assignee of an assigned thread, the team otherwise.

## Ask handoffs (007)

Apply 007 before upgrading the hosts. Pass `initialThreadId` to SupportLauncher for a private
link. The widget verifies the selected author and tenant. A missing thread never falls back to
another conversation. Staff must explicitly acknowledge the latest Ask request before closing
it. Assignment, reading or replying does not acknowledge or resume outbound activity. The
notification queue and request linkage are backend-only. Dashboard reads verified associations
through `app.support_ask_requests`, never from user-authored message metadata.

## Strict rules

- Access is RLS + `support.is_staff()` (same gate as dashboard `is_admin` / `managed_operator`). Do not add service-role paths in the browser.
- Message `sender_type` / `sender_user_id` are trigger-derived — never trust client claims.
- `sender_type = staff` only when the author is staff **and** the thread belongs to someone else (admins messaging their own product thread stay `user`).
- Keep styling on host shadcn tokens (`bg-background`, `text-foreground`). Do not ship a separate CSS theme.
- Refresh vendor copies via `scripts/sync-vendor.sh` after every library release.

## Pitfalls

- Forgetting to expose the `support` schema → PostgREST 404/PGRST106.
- Omitting the Tailwind content glob → widget looks unstyled.
- Pointing `notifyUrl` at a route without a service-role client → notify cannot update `last_staff_notified_at`.
- Leaving `/api/support/notify` unauthenticated → open email spam. Always pass `getAuthenticatedUserId` and/or `notifySecret`.
- Using stock `html2canvas` with Tailwind v4 → `oklch` parse errors; use `html2canvas-pro`.

## Testing

```bash
npm test
npm run build
```

## What this library does NOT do

- AI replies, macros, SLA, public help center, email ingestion
- Customer AI chat / `customer_agent`
- Intercom / third-party messenger wrappers
