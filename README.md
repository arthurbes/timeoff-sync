# Time-Off Sync Microservice

## Project Overview & Context
The **Time-Off Sync Microservice** acts as the core interface for the "ExampleHR" application while integrating seamlessly with an external Human Capital Management (HCM) system. The external HCM acts as the absolute "Source of Truth" for employee time-off data. Our service acts as a distributed orchestrator to manage fine-grained time-off balances (per-employee, per-location), handle optimistic reservations, and gracefully process background syncs and potential HCM rejections.

## Architecture & Technical Decisions
1. **Hybrid API Architecture**: 
   - **GraphQL** is utilized for Client-to-Server interactions (ExampleHR frontend), enabling flexible, nested data retrieval and type-safe mutations without over-fetching.
   - **REST** is implemented for Server-to-Server integrations, providing `webhook/realtime` and `batch-sync` endpoints to reconcile the local DB against the HCM push events.
2. **Saga Pattern**: Instead of relying on a fragile Two-Phase Commit (2PC) that locks local database resources while awaiting external HTTP responses (a major anti-pattern), we utilize the **Saga Pattern**. Time-off requests are enthusiastically "reserved" locally. Once approved, an async saga syncs with the HCM. If the HCM rejects the request, a Compensating Transaction fires locally to gracefully rollback the reservation.
3. **Stateful Idempotency**: We implemented the "Stripe Idempotency Pattern" for incoming mutations and webhooks. By utilizing a dedicated `IdempotencyRecord` entity tracking `IN_PROGRESS`, `COMPLETED`, and `FAILED` states, we prevent duplicate processing, double-booking, and race conditions from retries.
4. **Optimistic Locking**: Handled via TypeORM's `@VersionColumn`. Concurrent requests attempting to mutate an employee's balance will strictly evaluate the version. Since we are using SQLite, we bypassed explicit pessimistic locking (`FOR UPDATE`) as SQLite handles write serialization natively at the file-level lock.

## Setup & Execution Instructions

Ensure you have Docker and Docker Compose installed.

```bash
# Clone the repository and navigate into the directory
cd timeoff-sync

# Spin up the containers (NestJS Microservice + Mock HCM)
docker-compose up --build -d
```
The NestJS Microservice will run on `http://localhost:3000`.
The Mock HCM server will run on `http://localhost:4000`.

## Testing Instructions
This repository includes a rigorous Test Suite, including full lifecycle End-to-End (E2E) tests. The `SeedService` injects diverse testing scenarios into the database upon application boot.

To execute the test suite and generate a coverage report:
```bash
# Enter the microservice directory
cd microservice

# Install dependencies if not already present
npm install

# Run the E2E tests
npm run test:e2e
```
The suite verifies the Happy Path, Local Rejection, Saga Compensations, Idempotency guarantees, and Optimistic Lock verification.
