# Roomie Sync

Roomie Sync is a roommate coordination app built with Node.js, Express, PostgreSQL, and plain HTML/CSS/JavaScript.

## Features
- Signup and login with password hashing and server-side sessions.
- Create a household and share its join code, or join an existing household.
- Household-scoped tasks and events.
- Assign tasks to yourself or your roommate.
- Task states: `pending`, `accepted`, `disputed`, and `done`.
- Assignee-only accept/dispute controls for tasks assigned by the other roommate.
- Dispute reason presets, optional note, and an in-person conversation prompt.
- Creator-only task deletion and dispute resolution (reassign, reschedule, delete).
- Event pages with event-linked prep tasks.

## Requirements
- Node.js 18+
- PostgreSQL

## Setup
1. Install dependencies:
   ```bash
   npm install
   ```
2. Create a PostgreSQL database named `roomiesync` (or use another database name).
3. Copy `.env.example` to `.env` and set `DATABASE_URL` and a strong `SESSION_SECRET`.
4. Initialize the schema:
   ```bash
   npm run db:init
   ```
5. Start the app:
   ```bash
   npm start
   ```
6. Open http://localhost:3000.

## Household onboarding
The first roommate chooses **Create a household** during signup. Roomie Sync displays a join code on the task dashboard. The second roommate chooses **Join with a code** and enters that code. Each household is limited to two accounts.

## Important implementation notes
- All task and event reads and mutations are scoped to the signed-in user's household.
- Task action permissions are checked by the API, not only by the interface.
- Only the task creator can remove a task.
- Only the creator can resolve a disputed task.
- The assignee can accept or dispute a pending task assigned by the other roommate. The assignee can mark an accepted task done.
- Event prep tasks use the same task workflow as regular tasks.

## Demo/testing flow
1. Create the first account and copy its household join code.
2. Sign out, create a second account, and join with that code.
3. Sign in as roommate 1 and create a task assigned to roommate 2.
4. Sign in as roommate 2 and accept or dispute it.
5. Sign back in as roommate 1 to inspect the dispute and resolve it.
6. Create an event with preparation tasks and verify they appear on its event page and on the main task list.

## Limitations / follow-up improvements
- The initial UI uses simple browser prompts for some creator dispute-resolution and event prep interactions. These can be replaced with polished inline dialogs.
- The schema assumes each household has at most two users, enforced by signup logic. If multiple signups can happen concurrently in production, enforce the member limit with a database trigger or serialized household join transaction.
- Add CSRF protection, rate limiting, email verification/password reset, and production-grade session-secret management before public deployment.
