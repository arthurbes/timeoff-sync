# Time-Off Sync Microservice: Technical Requirement Document (TRD)

## 1. Architecture Overview

To fulfill the requirements of the ExampleHR application while treating the external Human Capital Management (HCM) system as the absolute "Source of Truth," we will implement a **Hybrid API Architecture**.

*   **GraphQL (Client-to-Server Communication):** The frontend (ExampleHR) requires a flexible and efficient way to retrieve complex, nested datasets (e.g., an employee's profile alongside their location, balances, and request history) and to mutate state (e.g., submitting or reviewing a time-off request). GraphQL is the optimal choice here, avoiding under/over-fetching and streamlining frontend development.
*   **REST & Reconciliation (Server-to-Server Integration):** We adopt a Hybrid Push/Pull with a Reconciliation Pattern. We expose REST endpoints to receive immediate `realtime` webhook updates from the HCM, while also exposing a `batch-sync` endpoint for the HCM to push its entire corpus nightly, ensuring Eventual Consistency and acting as a robust reconciliation mechanism.

## 2. Synchronization, State Strategy & Lifecycle

### 2.1 State Machine for TimeOffRequest
The lifecycle of a time-off request involves multiple actors (Employee, Manager, HCM) and must be strictly managed:
1.  **`PENDING_MANAGER_APPROVAL`**: Initial state when an employee submits a request. The requested days are moved to the `reservedBalance`.
2.  **`APPROVED_BY_MANAGER`**: The manager has approved the request locally. This state acts as a transitionary phase that triggers the async sync with the external HCM.
3.  **`REJECTED_BY_MANAGER`**: The manager rejected the request locally. The `reservedBalance` is immediately released back to `availableBalance`.
4.  **`SYNCED_WITH_HCM`**: The external HCM successfully accepted the request. The transaction is finalized. The `reservedBalance` is permanently deducted.
5.  **`FAILED_HCM_REJECTION`**: The external HCM rejected the request (e.g., due to invalid rules or out-of-sync balances). The transaction must be rolled back locally.

### 2.2 Saga Pattern and Compensating Transactions
Because we cannot hold database locks across HTTP requests to an external system, we utilize the **Saga Pattern**. 
*   **Optimistic Reservation:** When an employee requests time off, we immediately deduct the requested days from `availableBalance` and add them to `reservedBalance`. This provides instant feedback, prevents overdrawing, and safely queues the request.
*   **Execution:** Upon Manager approval, we dispatch a REST call to the HCM.
*   **Compensation:** If the HCM returns a `400 Bad Request` or fails repeatedly, a **Compensating Transaction** is triggered. The request state changes to `FAILED_HCM_REJECTION`, and the days are moved from `reservedBalance` back to `availableBalance`.

### 2.3 Optimistic Locking & Write Serialization
To prevent race conditions—particularly when an employee is requesting time off at the exact moment an incoming webhook or batch sync pushes an update—we employ **Optimistic Locking**. The `TimeOffBalance` entity will include a `@VersionColumn` (`version`). Every update must increment this version. If a background sync attempts to update a balance that has been mutated by an in-flight request, the transaction will fail (e.g., throwing an `OptimisticLockVersionMismatchError`), triggering a retry with the freshest data.

**Note on Pessimistic Locking:** While many relational databases support row-level pessimistic locking (`FOR UPDATE`), we intentionally bypassed Pessimistic Locking in our TypeORM queries. Because the application utilizes SQLite per project constraints, row-level locks are not supported; SQLite implicitly handles write serialization at the file level.

### 2.4 Why Two-Phase Commit (2PC) is Unsuited
2PC relies on a coordinator locking resources across all participating databases until a commit/rollback is finalized. In a distributed environment involving an external REST API (the HCM), holding local database locks while waiting for a remote HTTP response is an anti-pattern. It leads to connection pool exhaustion, massive latency, and system fragility. The Saga pattern (eventual consistency with compensation) is the correct architectural choice.

## 3. API Contracts

### 3.1 GraphQL API (Client-Facing)

```graphql
type TimeOffBalance {
  id: ID!
  availableBalance: Float!
  reservedBalance: Float!
  version: Int!
}

type TimeOffRequest {
  id: ID!
  employeeId: String!
  locationId: String!
  days: Float!
  status: RequestStatus!
}

enum RequestStatus {
  PENDING_MANAGER_APPROVAL
  APPROVED_BY_MANAGER
  REJECTED_BY_MANAGER
  SYNCED_WITH_HCM
  FAILED_HCM_REJECTION
}

type EmployeeDashboard {
  employeeId: String!
  locationId: String!
  balances: TimeOffBalance!
  history: [TimeOffRequest!]!
}

type Query {
  getEmployeeDashboard(employeeId: String!, locationId: String!): EmployeeDashboard!
}

type Mutation {
  requestTimeOff(employeeId: String!, locationId: String!, days: Float!): TimeOffRequest!
  reviewTimeOffRequest(requestId: ID!, managerId: String!, status: String!): TimeOffRequest! # status: 'APPROVE' | 'REJECT'
}
```

### 3.2 REST API (HCM Integration & Reconciliation)

*   **`POST /api/internal/hcm/webhook/realtime`**
    *   **Purpose:** Receive single balance updates immediately from the HCM (low cost, fast).
    *   **Payload:** `{ "employeeId": "123", "locationId": "LOC_1", "newAvailableBalance": 20.0 }`
    *   **Behavior:** Upserts the `TimeOffBalance`. If a `reservedBalance` exists, the new `availableBalance` pushed by the HCM strictly represents the actual available pool minus our local reservation.

*   **`POST /api/internal/hcm/batch-sync`**
    *   **Purpose:** Nightly full sync pushed by the HCM to act as a Reconciliation mechanism, ensuring Eventual Consistency for any dropped webhooks.
    *   **Payload:** `[ { "employeeId": "123", "locationId": "LOC_1", "balance": 20.0 }, ... ]`
    *   **Behavior:** Implements a diffing/hash strategy. The microservice compares the incoming payload against current records and ONLY performs database `UPDATE`s on records that have genuinely changed. This prevents massive unnecessary writes.

## 4. Data Models

```typescript
// Employee Entity
@Entity()
class Employee {
  @PrimaryColumn() id: string;
  @Column() name: string;
}

// Location Entity
@Entity()
class Location {
  @PrimaryColumn() id: string;
  @Column() name: string;
}

// TimeOffRequest Entity
@Entity()
class TimeOffRequest {
  @PrimaryGeneratedColumn('uuid') id: string;
  @ManyToOne(() => Employee) employee: Employee;
  @ManyToOne(() => Location) location: Location;
  @Column('float') days: number;
  @Column() status: string; // Enum mapping to RequestStatus
  @CreateDateColumn() createdAt: Date;
}

// TimeOffBalance Entity
@Entity()
@Unique(['employee', 'location'])
class TimeOffBalance {
  @PrimaryGeneratedColumn('uuid') id: string;
  @ManyToOne(() => Employee) employee: Employee;
  @ManyToOne(() => Location) location: Location;
  
  @Column('float') availableBalance: number;
  @Column('float', { default: 0 }) reservedBalance: number;
  
  @VersionColumn() version: number; // Optimistic Locking
}
```

## 5. Idempotency & Resilience

*   **Stateful Idempotency (Stripe Pattern):** To prevent double-booking or duplicate processing, we implemented the Stripe Idempotency Pattern. An `IdempotencyRecord` entity natively manages the `IN_PROGRESS`, `COMPLETED`, and `FAILED` state of inbound API calls using explicit `idempotencyKey` values. If an identical request arrives while the original is still in progress, a 409 Conflict is returned. If the original completed, the cached `responseBody` is instantly returned.
*   **Batch Diffing (Performance):** The nightly `batch-sync` relies on hash comparisons (e.g., hashing the payload row and comparing it to a stored hash) to ensure only delta updates trigger database writes.
*   **Retries and Timeouts:**
    *   Calls to push approved requests to the HCM (`POST /hcm/time-off`) will be wrapped in an exponential backoff retry mechanism (e.g., using `nestjs/axios` with interceptors or a dedicated resilience library like `cockatiel`).
    *   If the HCM network is unreachable after all retries, the request enters a dead-letter state or triggers the compensation rollback depending on the severity of the timeout.
*   **Batch Override Safety:** When `batch-sync` or `realtime` webhooks arrive, they override the `availableBalance` but MUST NOT overwrite the `reservedBalance`. The calculation for the newly applied balance should respect existing reservations to ensure concurrent employee requests are not dropped.
