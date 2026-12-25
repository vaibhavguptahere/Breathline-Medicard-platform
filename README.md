# Breathline

[![Breathline CI](https://github.com/vaibhavguptahere/Breathline-Medicard-platform/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vaibhavguptahere/Breathline-Medicard-platform/actions/workflows/ci.yml)

Breathline is a full-stack healthcare management platform built with Next.js 15 (App Router, JavaScript), MongoDB/Mongoose, and Cloudinary. It separates routine, patient-approved medical record sharing from time-limited, revocable emergency QR access restricted to explicitly flagged records.

> **Disclaimer:** Breathline is an academic and portfolio software project. It does not replace licensed medical professionals, and its built-in AI assistant endpoints use rule-based/template logic rather than external LLM or OCR services.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Implemented Features](#2-implemented-features)
3. [Technology Stack](#3-technology-stack)
4. [System Architecture](#4-system-architecture)
5. [Authentication, Security and Privacy](#5-authentication-security-and-privacy)
6. [Error Handling and Observability](#6-error-handling-and-observability)
7. [Engineering Decisions and Trade-offs](#7-engineering-decisions-and-trade-offs)
8. [Testing and Coverage](#8-testing-and-coverage)
9. [Continuous Integration](#9-continuous-integration)
10. [API Documentation](#10-api-documentation)
11. [Database Design](#11-database-design)
12. [Local Development Setup](#12-local-development-setup)
13. [Live Demo and Screenshots](#13-live-demo-and-screenshots)
14. [Limitations and Future Enhancements](#14-limitations-and-future-enhancements)
15. [Contributors](#15-contributors)

---

## 1. Project Overview

In emergency care situations, critical patient context—such as allergies, ongoing prescriptions, and emergency contacts—is frequently fragmented across clinics, hospitals, and paper records. At the same time, exposing a patient's full medical history without consent creates privacy risks.

Breathline addresses this trade-off through a role-based web platform with four roles:

- **Patient:** Manages personal medical records, uploads documents, controls doctor access grants, and generates or revokes emergency QR codes.
- **Doctor:** Submits verification credentials, requests access to specific patient record categories, and views, downloads, or uploads records only within granted permissions.
- **Emergency Responder:** Uses the scanner portal to retrieve explicitly emergency-visible patient information via QR token and reviews their own access history.
- **Admin:** Reviews doctor verification submissions and cached registry lookups, oversees access requests, and inspects security audit logs.

---

## 2. Implemented Features

### Patient Dashboard
- Account registration and login backed by `bcryptjs` password hashing and `HS256` JWT sessions.
- Create, list (paginated and category-filtered), view, update, and delete medical records (`app/dashboard/patient/records`).
- Multi-file medical document upload (max 5 files per request, up to 10 MB each) stored in Cloudinary with authenticated delivery.
- Secure file view/download via time-limited signed Cloudinary URLs.
- Emergency QR code generation with selectable expiry (`1h`, `6h`, `12h`, `24h`, `48h`, `7d`), QR download/copy UI, and one-click revocation (`app/dashboard/patient/emergency-qr`).
- Patient-controlled record sharing: grant time-limited access (`7d`, `30d`, `90d`, `1y`) to doctors by category and access level (`read`, `write`, `full`), approve/deny incoming access requests, and revoke permissions at any time.
- Dashboard metrics, profile management, and notification settings.

### Doctor Dashboard
- Profile and credential management, including optional license lookup against the NMC API with MongoDB caching (`POST /api/verify-doctor`) and optional hospital lookup against the ABDM API (`POST /api/verify-hospital`, when configured).
- Doctor verification document submission form and status tracking (`app/dashboard/doctor/verification`).
- Request-and-approve workflow to request access to patient records, edit/delete pending requests, and view granted patients.
- Authorized access to patient records, record-level downloads (requires `write` or `full` permission), and file uploads to authorized patient records.
- Dashboard activity trends and recent patient access logs.

### Emergency Responder Dashboard & Public Portal
- Public emergency access portal (`/emergency`) and authenticated responder scanner (`/dashboard/emergency/scanner`) both backed by `POST /api/auth/emergency/access`.
- Server-side QR token verification returning only core patient identity/emergency contact details and records marked `metadata.isEmergencyVisible: true`.
- Responder dashboard metrics, recent scan history (`/dashboard/emergency/history`), access monitoring (`/dashboard/emergency/access`), and profile/settings pages.
- React error boundaries protecting the emergency portal, QR scanner, and patient QR generator views.

### Administration
- Admin dashboard (`/dashboard/admin`) displaying verification counts, access request stats, and recent high/critical audit events.
- Approve, reject, suspend, or request resubmission on doctor verification submissions.
- Review and resolve cached doctor/hospital verification entries.
- Query and filter security audit logs (`GET /api/admin/audit-logs`).
- Admin-protected hospital creation (`POST /api/hospitals`) and sample seeding (`POST /api/admin/seed-hospitals`).

### Rule-Based / Simulated AI Assistant Features
- Chat assistant (`POST /api/ai/openai-chat`) with intent matching against recent record keywords and shared daily quota tracking (`GET /api/ai/rate-limit`).
- Smart diagnosis helper (`POST /api/ai/smart-diagnosis`) using keyword extraction and scoring over symptoms, vitals, labs, and authorized records.
- Document analysis (`POST /api/ai/analyze-document`) and patient summary (`POST /api/ai/patient-summary`) endpoints returning **simulated template responses** for UI demonstration.
- *Note:* None of these endpoints call an external LLM or OCR engine.

---

## 3. Technology Stack

| Category | Technologies |
| --- | --- |
| **Frontend** | Next.js `15.5.9` (App Router, JavaScript), React `19`, Tailwind CSS `4`, Radix UI primitives, `lucide-react`, `qrcode.react`, `sonner`, `vaul`, `date-fns`, `next-themes` |
| **Backend** | Next.js Route Handlers (Node.js runtime, REST APIs, JavaScript), modular service layer (`lib/services/`) |
| **Database & Storage** | MongoDB with Mongoose `8.15.2`; Cloudinary `2.8.0` for medical document storage and signed delivery |
| **Authentication** | `jsonwebtoken` (`HS256` with explicit token-type claims), `bcryptjs` (12 salt rounds) |
| **Security & Reliability** | Node.js `crypto` (`AES-256-GCM` utility, SHA-256 token hashing, timing-safe setup token check), custom magic-byte upload validator, in-memory rate limiter, bounded exponential backoff retry helper, HTTP security headers in `next.config.mjs` |
| **Telemetry & Observability** | Custom structured JSON logger (`lib/logger.js`), `GET /api/health` endpoint, `@vercel/analytics`, `@vercel/speed-insights` |
| **Testing** | Vitest `5.1.2`, `@vitest/coverage-v8` |
| **Linting & CI** | ESLint `9` (`eslint-config-next`), GitHub Actions (`.github/workflows/ci.yml`) |

---

## 4. System Architecture

```mermaid
flowchart TD
    Client["Next.js App Router UI (React 19 + Error Boundaries)"] --> Routes["API Route Handlers (app/api/**)"]
    Routes --> Middleware["Auth & RBAC Middleware (middleware/auth.js)"]
    Routes --> Utils["Cross-Cutting Utilities (validation, rateLimit, errors, logger, retry)"]
    Middleware --> Services["Service Layer (lib/services/*)"]
    Routes --> Services

    Services --> AuthSvc["authService.js"]
    Services --> RecordSvc["medicalRecordService.js"]
    Services --> EmergencySvc["emergencyAccessService.js"]
    Services --> AuditSvc["auditService.js"]

    AuthSvc --> Mongo[("MongoDB (Mongoose Models)")]
    RecordSvc --> Mongo
    RecordSvc --> Cloudinary[("Cloudinary (Authenticated Storage)")]
    EmergencySvc --> Mongo
    AuditSvc --> Mongo

    Routes --> External["Optional External Registries (NMC / ABDM APIs)"]
    Routes --> AI["Rule-Based / Simulated AI Endpoints (app/api/ai/*)"]
```

### Project Structure

```text
app/
  api/
    admin/          # Audit logs, verification review, stats, hospital seed, setup-admin
    ai/             # Rule-based chat, smart diagnosis, rate limit, simulated templates
    auth/           # login, register, notifications, patient/, doctor/, emergency/
    files/          # Secure download, stream, and view routes
    health/         # Health-check endpoint (GET /api/health)
    hospitals/      # Hospital listing, creation (admin), and doctor lookup
    verify-doctor/  # Cached NMC license verification
    verify-hospital/# Cached ABDM hospital verification
  dashboard/        # Role-based UI routes (patient, doctor, emergency, admin)
  emergency/        # Public emergency QR portal
  login/            # Sign-in page
  register/         # Registration page
components/         # Reusable forms, layout, admin views, ErrorBoundary, Radix UI wrappers
context/            # AuthContext (safe localStorage parsing) and ThemeContext
docs/
  openapi.yaml      # OpenAPI 3.1 specification for the REST API
lib/
  services/         # Business logic modules separated from route handlers
    auditService.js
    authService.js
    emergencyAccessService.js
    medicalRecordService.js
  auth.js           # bcrypt, HS256 JWT signing/verification, token hashing
  cloudinary.js     # Authenticated uploads, retryable delete/fetch, signed URLs
  encryption.js     # AES-256-GCM encryption/decryption helper
  errors.js         # AppError hierarchy and centralized API error handler
  logger.js         # Structured JSON logging with sensitive-field redaction
  mongodb.js        # Cached MongoDB connection manager with retry
  rateLimit.js      # In-memory fixed-window rate limiters
  retry.js          # Bounded exponential backoff utility for idempotent ops
  validation.js     # Input, pagination, QR expiry, and magic-byte file validators
middleware/
  auth.js           # Bearer extraction, token-type enforcement, RBAC helpers
models/             # 11 Mongoose schemas
__tests__/          # 6 Vitest unit and integration test suites + setup.js
```

### Why the Service Layer Exists

Route handlers in `app/api/**` are responsible for HTTP parsing, rate limiting, calling authentication middleware, delegating business logic, and formatting responses. Business rules—such as permission checks, emergency payload restriction, QR revocation, and audit logging—live inside `lib/services/*`. This separation:

- Reduces duplication across patient, doctor, emergency, and file routes.
- Allows security-critical rules to be unit-tested directly without spinning up an HTTP server or live database.
- Keeps authorization and error-handling semantics consistent across endpoints.

---

## 5. Authentication, Security and Privacy

- **JWT Authentication (`lib/auth.js`):** Signs tokens explicitly with `HS256` and embeds a `type` claim (`auth` with `7d` default expiry for user sessions; `emergency` with allowlisted `1h`–`7d` expiry for QR codes). Fails closed in `NODE_ENV=production` if `JWT_SECRET` is unset.
- **Token-Type Isolation (`middleware/auth.js`):** `verifyAuthToken` rejects tokens where `type === 'emergency'`, preventing a scanned emergency QR token from authenticating as the patient on account routes.
- **Password Hashing:** `bcryptjs` with 12 salt rounds; password policy enforces 8–128 characters with at least one letter and one number.
- **Role-Based Access Control (RBAC):** `requireAuth(request, allowedRoles)` validates token integrity, user existence, `isActive === true`, and allowed role. Self-registration is restricted to `patient`, `doctor`, and `emergency`; `admin` self-registration is blocked (`403`).
- **Resource-Level Authorization (`lib/services/medicalRecordService.js`):** Patients can access only their own records (`patientId === user._id`). Doctors require an active, non-expired `accessPermissions` entry matching their `doctorId`; downloads and uploads require `write` or `full` access level.
- **Emergency QR Restrictions & Revocation (`lib/services/emergencyAccessService.js`):**
  - Each QR token embeds a UUID `jti`; only its **SHA-256 hash** (`tokenHash`) is persisted in `EmergencyQRToken`.
  - Patients can revoke a specific token (`?tokenId=...`) or all active tokens (`DELETE /api/auth/patient/emergency-qr`).
  - `POST /api/auth/emergency/access` returns only `firstName`, `lastName`, `dateOfBirth`, `phone`, `emergencyContact`, and records where `metadata.isEmergencyVisible === true`. Account email, password hash, home address, and non-emergency records are excluded.
  - Emergency file routes (`GET /api/files/{download,view,stream}/[fileId]?emergency=...`) verify both patient ownership (`decoded.userId === record.patientId`) and `isEmergencyVisible === true`.
- **Medical Document Protection (`lib/cloudinary.js`, `lib/validation.js`):** Validates MIME type, file extension, file count (max 5), size (max 10 MB), filename sanitization, and magic bytes (`PDF`, `JPEG`, `PNG`, `WebP`, `TXT`) before upload. New uploads default to Cloudinary `authenticated` delivery and are retrieved through 5-minute signed URLs (`getSignedFileUrl`). Legacy `upload` assets remain accessible via signed URLs.
- **Application-Level Encryption Helper (`lib/encryption.js`):** Implements `AES-256-GCM` with random 12-byte IVs and authentication tags (`iv:authTag:ciphertext`), failing closed in production if `ENCRYPTION_KEY` is missing. *(See Limitations: this helper is tested and available, though record fields and Cloudinary blobs are not automatically encrypted with it on write.)*
- **Input Validation & Sanitization:** Validates ObjectIds, email format/normalization, pagination bounds, record payloads (partial updates avoid overwriting omitted fields), and allowed enums.
- **Rate Limiting (`lib/rateLimit.js`):** Process-local fixed-window limiters returning `429` with `Retry-After` headers on login/register/change-password (`20 / 15m`), emergency access (`15 / 1m`), QR generation (`20 / 1h`), verification lookups (`30 / 1h`), and AI chat (`50 / 24h`).
- **Audit Logging (`lib/services/auditService.js`):** Records security events (login success/failure, registration, password changes, record CRUD, file downloads/uploads, access grants/revocations, QR generation/revocation, emergency access granted/denied, unauthorized attempts, and admin actions) with automatic sensitive-key redaction. `AccessLog` stores `emergencyTokenId` rather than raw JWT strings. Audit log queries are restricted to `admin`.
- **Admin Bootstrap Protection:** `POST /api/admin/setup-admin` has no hardcoded credentials; it stays disabled (`403`) unless `ADMIN_SETUP_TOKEN`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` are configured in the environment and compared via `crypto.timingSafeEqual`.
- **HTTP Security Headers (`next.config.mjs`):** Disables `X-Powered-By` and configures `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.
- **Environment Variable Hygiene:** `.gitignore` excludes `.env*` while keeping the sanitized `.env.example` template tracked.

### Key Security Trade-off: Emergency Accessibility vs. Privacy

Emergency QR access intentionally works without responder login so an incapacitated patient's critical information can be retrieved quickly. To bound the risk of token exposure, QR codes are short-lived, revocable via `EmergencyQRToken`, rate-limited, restricted strictly to `isEmergencyVisible: true` records and minimal contact fields, disallowed from authenticating on normal account routes, and logged on every attempt without persisting the raw token.

*Note:* Breathline does **not** claim HIPAA/GDPR/ABDM certification, end-to-end encryption, or production clinical compliance.

---

## 6. Error Handling and Observability

- **Centralized Exception Handling (`lib/errors.js`):** `handleApiError` normalizes operational `AppError` subclasses, Mongoose `CastError` (`400`), `ValidationError` (`400`), duplicate key `11000` (`409`), JWT errors (`401`), JSON syntax errors (`400`), and Mongo network/timeout errors (`503`). Unexpected internal errors return a generic `500` message without leaking stack traces in production.
- **Request Correlation:** Every error and handled response includes an `X-Request-Id` header matching the server log entry.
- **Structured Logging (`lib/logger.js`):** Emits single-line JSON logs with timestamp, level, service name, request ID, and redacted metadata (masks passwords, tokens, authorization headers, secrets, and JWT-shaped strings).
- **Retry Mechanisms (`lib/retry.js`):** Bounded exponential backoff with jitter for transient errors (`MongoNetworkError`, `MongoTimeoutError`, `ECONNRESET`, `ETIMEDOUT`, HTTP `429`/`502`/`503`/`504`) applied only to idempotent/safe operations: MongoDB connection, Cloudinary delete/fetch, and external NMC/ABDM GET calls (which also use `AbortSignal.timeout(10000)`).
- **Failure Handling:**
  - **MongoDB failures** return `503 DATABASE_ERROR` rather than crashing route handlers; cached connection promises are cleared on failure so subsequent requests can retry.
  - **Cloudinary failures** surface as `502 ExternalServiceError` with structured error logging.
  - **QR access failures** distinguish missing/malformed (`400`) from invalid, expired, wrong-type, or revoked tokens (`401`), record `EMERGENCY_ACCESS_DENIED` audit events, and display error states in the UI.
- **Health-Check Endpoint (`GET /api/health`):** Reports `status` (`ok` or `degraded`), uptime, response latency, and MongoDB connection state (`200` when connected or unconfigured, `503` when unreachable).

---

## 7. Engineering Decisions and Trade-offs

- **JavaScript and Next.js App Router:** Using a single full-stack JavaScript codebase reduces context switching between frontend and backend and aligns with existing team conventions and dependencies. *Trade-off:* lacks compile-time static typing compared to TypeScript, compensated partly through explicit runtime validators (`lib/validation.js`) and automated tests.
- **MongoDB (Mongoose) for Medical Records:** Document storage fits variable medical record structures (metadata, embedded file lists, per-record `accessPermissions` arrays) and enables single-document authorization checks. *Trade-off:* cross-collection reporting requires aggregation pipelines and careful indexing; large embedded permission lists would eventually require a separate collection.
- **Cloudinary for Document Storage:** Offloads binary storage, MIME/format handling, and time-limited signed URLs from the Next.js server. *Trade-off:* introduces an external dependency whose outages must be handled gracefully (`502` responses and retry on safe operations).
- **Modular Service Layer:** Extracting `lib/services/*` avoids duplicating authorization and audit logic across 40+ route handlers while staying lightweight (plain functions rather than unnecessary class hierarchies).
- **Role-Based + Resource-Level Authorization:** Combining coarse role gates (`requireAuth`) with fine-grained ownership/permission checks ensures a compromised or curious user in the right role still cannot read unrelated patient records.
- **In-Memory Rate Limiting:** Zero external infrastructure required for single-instance hosting and local development, at the cost of not synchronizing limits across multiple serverless or container instances.
- **Vitest for Automated Testing:** Native ESM support, fast execution, simple `@/*` alias configuration, and built-in `v8` coverage reporting without complex Babel/Jest setup.

---

## 8. Testing and Coverage

Tests are written in JavaScript using **Vitest** (`vitest.config.mjs`) with mocked MongoDB models, Cloudinary SDK calls, and external APIs against isolated synthetic data (`__tests__/setup.js`). No test connects to a live or production database.

### Test Suites

| File | Coverage Area |
| --- | --- |
| `__tests__/auth.test.js` | Password hashing, HS256 JWT signing/expiry, rejecting QR tokens as Bearer auth, middleware RBAC, login/register/password-change flows, blocking `admin` self-registration |
| `__tests__/medical-records.test.js` | Record ownership, doctor permission expiry & `read`/`write` enforcement, emergency file scoping, upload validation, Cloudinary upload failures, CRUD routes, DB `503` handling |
| `__tests__/emergency-qr.test.js` | Hashed QR issuance, expiry allowlist, token revocation, malformed/expired/revoked/wrong-type rejection, restricted payload verification, cross-patient file download block |
| `__tests__/encryption-validation.test.js` | AES-256-GCM round-trip and tamper detection, ObjectId/email/password/filename validation, magic-byte file checks, retry backoff, rate limiter, log redaction, error normalization |
| `__tests__/audit-and-routes.test.js` | Audit log redaction and failure resilience, `GET /api/health` states, disabled/invalid `setup-admin`, non-admin hospital creation block, unauthorized doctor upload block |
| `__tests__/infrastructure.test.js` | `lib/cloudinary.js` authenticated uploads, signed URLs, missing-credential fail-closed checks, delete/fetch retries; `lib/mongodb.js` connection states, retries, and failure handling |

### Verified Local Test Results

Results below reflect coverage of the **tested backend libraries and middleware (`lib/**` and `middleware/**`, excluding `lib/fileDownload.js` and `lib/utils.js`)**, not the entire Next.js UI or all route handler files:

| Metric | Result |
| --- | ---: |
| Test Files | 6/6 Passed |
| Test Cases | 58/58 Passed |
| Statement Coverage | 80.21% |
| Branch Coverage | 73.13% |
| Function Coverage | 90.52% |
| Line Coverage | 81.80% |

### Testing Commands

```bash
npm test              # Run all Vitest suites once
npm run test:watch    # Run Vitest in watch mode
npm run test:coverage # Run tests and generate v8 coverage report (coverage/)
```

---

## 9. Continuous Integration

GitHub Actions (`.github/workflows/ci.yml`, workflow name: **Breathline CI**) runs automatically on pushes to `main` and `improvement/ci-pipeline`, and on pull requests targeting `main`, using Node.js `22.17.0` with no production database secrets:

1. **Install dependencies:** `npm ci`
2. **Lint:** `npm run lint`
3. **Test & coverage:** `npm run test:coverage`
4. **Upload coverage artifact:** uploads `coverage/` as `breathline-coverage-report` via `actions/upload-artifact@v4`
5. **Production build verification:** `npm run build`

The latest verified GitHub Actions run passed all checks, executing 58 passing test cases across 6 test files.

---

## 10. API Documentation

An OpenAPI 3.1 specification covering the REST API is available in [`docs/openapi.yaml`](docs/openapi.yaml) (no hosted Swagger UI or Postman collection is configured).

### Key Endpoints

| Method | Path | Purpose | Auth | Authorized Roles |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Service and MongoDB health check | Public | Any |
| `POST` | `/api/auth/register` | Register a new account (rate-limited) | Public | Self-register: `patient`, `doctor`, `emergency` |
| `POST` | `/api/auth/login` | Authenticate and receive HS256 JWT (rate-limited) | Public | Any active user |
| `GET` / `PATCH` | `/api/auth/notifications` | List role notifications / acknowledge update (stub) | Bearer JWT | Authenticated users |
| `GET` / `POST` | `/api/auth/patient/records` | List (paginated) or create medical records | Bearer JWT | `patient` |
| `GET` / `PUT` / `DELETE` | `/api/auth/patient/records/[recordId]` | Read, partially update, or delete owned record | Bearer JWT | `patient` (owner) |
| `GET` | `/api/auth/patient/records/[recordId]/download` | Retrieve signed download URL for owned file | Bearer JWT | `patient` (owner) |
| `POST` | `/api/auth/patient/upload` | Upload validated medical files (max 5, 10 MB each) | Bearer JWT | `patient` |
| `POST` / `DELETE` | `/api/auth/patient/emergency-qr` | Issue or revoke emergency QR token(s) | Bearer JWT | `patient` |
| `GET` / `POST` | `/api/auth/patient/shared-access` | List or grant doctor access to record categories | Bearer JWT | `patient` |
| `DELETE` | `/api/auth/patient/shared-access/[accessId]` | Revoke a doctor's access across patient records | Bearer JWT | `patient` |
| `GET` | `/api/auth/patient/access-requests` | List incoming doctor access requests | Bearer JWT | `patient` |
| `PATCH` | `/api/auth/patient/access-requests/[requestId]` | Approve or deny a doctor access request | Bearer JWT | `patient` (owner) |
| `GET` / `PUT` | `/api/auth/patient/profile` & `settings` | Manage patient profile and settings | Bearer JWT | `patient` (`GET profile` allows any authenticated role) |
| `GET` | `/api/auth/patient/dashboard-stats` | Patient record/sharing statistics | Bearer JWT | `patient` |
| `GET` | `/api/auth/doctor/patients` | List patients with active granted access | Bearer JWT | `doctor` |
| `POST` | `/api/auth/doctor/request-access` | Request access to a patient's records | Bearer JWT | `doctor` |
| `GET` | `/api/auth/doctor/access-requests` | List doctor's sent access requests | Bearer JWT | `doctor` |
| `PUT` / `DELETE` | `/api/auth/doctor/access-requests/[requestId]` | Edit or delete a pending access request | Bearer JWT | `doctor` (owner) |
| `GET` | `/api/auth/doctor/patient-records/[patientId]` | List authorized patient records | Bearer JWT | `doctor` (with active grant) |
| `GET` | `/api/auth/doctor/patient-records/[patientId]/[recordId]` | View a specific authorized record | Bearer JWT | `doctor` (with active grant) |
| `GET` | `/api/auth/doctor/patient-records/[patientId]/[recordId]/download` | Download file from authorized record | Bearer JWT | `doctor` (`write`/`full` grant) |
| `POST` | `/api/auth/doctor/patient-records/[patientId]/upload` | Upload validated files to patient record | Bearer JWT | `doctor` (`write`/`full` grant) |
| `GET` / `POST` | `/api/auth/doctor/verification/upload` | View status or submit verification metadata | Bearer JWT | `doctor` |
| `GET` / `PUT` | `/api/auth/doctor/profile`, `settings`, `change-password` | Manage doctor account | Bearer JWT | `doctor` |
| `GET` | `/api/auth/doctor/dashboard-stats` | Doctor activity and patient metrics | Bearer JWT | `doctor` |
| `POST` | `/api/auth/emergency/access` | Retrieve restricted emergency data via QR token (rate-limited) | QR Token (optional Bearer) | Public or `emergency` |
| `GET` | `/api/auth/emergency/dashboard-stats` | Responder scan metrics and history | Bearer JWT | `emergency` |
| `GET` / `PUT` / `POST` | `/api/auth/emergency/profile`, `settings`, `change-password` | Manage emergency responder account | Bearer JWT | `emergency` |
| `GET` | `/api/files/download/[fileId]` | Signed download URL (owner, granted doctor, or matching emergency QR) | Bearer JWT or QR | `patient`, granted `doctor`, `emergency`, matching QR |
| `GET` | `/api/files/view/[fileId]` | File preview metadata and signed URL | Bearer JWT or QR | `patient`, granted `doctor`, `emergency`, matching QR |
| `GET` | `/api/files/stream/[fileId]` | Redirect to signed Cloudinary URL | Bearer JWT or QR | `patient`, granted `doctor`, `emergency`, matching QR |
| `GET` / `POST` | `/api/hospitals` | List active hospitals / create hospital | Public (`GET`) / Bearer JWT (`POST`) | Public / `admin` |
| `GET` | `/api/hospitals/[hospitalId]/doctors` | List active doctors at a hospital | Public | Any |
| `GET` / `POST` | `/api/verify-doctor` | Check or query NMC doctor license cache (rate-limited) | Public | Any |
| `GET` / `POST` | `/api/verify-hospital` | Check or query ABDM hospital cache (rate-limited) | Public | Any |
| `POST` | `/api/ai/openai-chat` | Rule-based chat assistant (daily quota) | Bearer JWT | `patient`, authorized `doctor` |
| `GET` | `/api/ai/rate-limit` | Check daily AI assistant quota | Bearer JWT | Authenticated users |
| `POST` | `/api/ai/smart-diagnosis` | Keyword-based analysis helper | Bearer JWT | `patient`, authorized `doctor` |
| `POST` | `/api/ai/analyze-document` | Simulated document analysis template | Bearer JWT | Authenticated users |
| `POST` | `/api/ai/patient-summary` | Simulated patient summary template | Bearer JWT | Authenticated users |
| `GET` / `POST` | `/api/admin/audit-logs` | Query or create audit log entries | Bearer JWT | `admin` |
| `GET` | `/api/admin/dashboard-stats` | Admin verification and audit summary | Bearer JWT | `admin` |
| `GET` / `PATCH` | `/api/admin/doctor-verification` | Review doctor verification submissions | Bearer JWT | `admin` |
| `GET` | `/api/admin/patient-access-requests` | Oversee patient access requests | Bearer JWT | `admin` |
| `GET` | `/api/admin/verification-cache` | List cached verification records | Bearer JWT | `admin` |
| `PATCH` | `/api/admin/verify-doctor-cache` | Approve/reject cached doctor license | Bearer JWT | `admin` |
| `GET` / `POST` | `/api/admin/seed-hospitals` | Get count or seed sample hospitals | Public (`GET`) / Bearer JWT (`POST`) | Public / `admin` |
| `GET` / `POST` | `/api/admin/setup-admin` | Check status or bootstrap initial admin | `x-setup-token` header (`POST`) | Env-gated bootstrap only |

---

## 11. Database Design

All schemas are defined with Mongoose under `models/` and use synthetic test data during automated tests.

| Model | Purpose | Key Relationships & Indexes |
| --- | --- | --- |
| `User` | Accounts for `patient`, `doctor`, `emergency`, and `admin` roles with role-specific `profile` subdocuments | Unique `email` (lowercased); optional `profile.hospitalId` → `Hospital` |
| `MedicalRecord` | Patient medical record metadata, uploaded file descriptors (`cloudinaryPublicId`, `storageAccessType`), `metadata.isEmergencyVisible`, and embedded `accessPermissions` (`doctorId`, `granted`, `grantedAt`, `expiresAt`, `accessLevel`) | `patientId` → `User` (indexed); `metadata.doctorId` → `User`; `accessPermissions.doctorId` → `User` |
| `EmergencyQRToken` | Revocable QR token ledger storing `jti`, SHA-256 `tokenHash`, `expiresIn`, `expiresAt`, `revokedAt`, `useCount` (never raw JWTs) | `patientId` → `User` (indexed); unique `jti` & `tokenHash`; TTL purge 30 days after `expiresAt` |
| `AccessRequest` | Active doctor-to-patient request workflow (`pending`, `approved`, `denied`, `expired`), requested categories, urgency, and duration | `doctorId` → `User`; `patientId` → `User` |
| `PatientAccessRequest` | Additional access request model queried by admin oversight routes (`pending`, `approved`, `rejected`, `expired`, `access_revoked`) | `doctorId` → `User`; `patientId` → `User` |
| `AccessLog` | Medical record and emergency scan access trail (`view`, `download`, `upload`, `emergency-access`, `qr-access`) | `patientId` → `User`; nullable `accessorId` → `User`; `recordId` → `MedicalRecord`; indexed on `(patientId, timestamp)` and `(accessorId, timestamp)`; stores `emergencyTokenId` only |
| `AuditLog` | Security audit events with `action` enum, `actorRole`, `targetType`, `severity`, `status`, `requestId`, and redacted `details` | Indexed on `(action, timestamp)`, `(actorId, timestamp)`, `(targetId, timestamp)`, and `timestamp` |
| `DoctorVerification` | Doctor credential submission state (`not_submitted` → `verified` / `rejected` / `suspended`), document metadata, and submission history | Unique `doctorId` → `User` |
| `DoctorVerificationCache` | Cached responses from NMC doctor license lookups | Unique `licenseNumber`; 1-year TTL on `createdAt` |
| `Hospital` | Hospital directory entries used for doctor affiliation | Unique `name` |
| `HospitalVerificationCache` | Cached responses from ABDM hospital verification lookups | Unique `hospitalId`; 1-year TTL on `createdAt` |

---

## 12. Local Development Setup

### Prerequisites
- Node.js `22.x` (CI runs `22.17.0`) and npm
- A MongoDB database URI (local or Atlas)
- A Cloudinary account for document upload/download testing

### Installation & Running Locally

```bash
git clone https://github.com/vaibhavguptahere/Breathline-Medicard-platform.git
cd Breathline-Medicard-platform
npm ci
```

Copy `.env.example` to `.env.local` and fill in your own values (never commit real secrets):

```bash
cp .env.example .env.local
```

Required and optional environment variables:

```env
# Database
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>/<dbname>

# Security (required in production; generate long random values)
JWT_SECRET=<your-jwt-secret>
ENCRYPTION_KEY=<your-32-byte-encryption-key>

# Cloudinary document storage
CLOUDINARY_CLOUD_NAME=<your-cloud-name>
CLOUDINARY_API_KEY=<your-api-key>
CLOUDINARY_API_SECRET=<your-api-secret>

# Optional: One-time admin account bootstrap (disabled unless ADMIN_SETUP_TOKEN is set)
ADMIN_SETUP_TOKEN=<your-one-time-setup-token>
ADMIN_EMAIL=<admin@example.com>
ADMIN_PASSWORD=<strong-password-min-8-chars-with-letter-and-number>
ADMIN_NAME=Admin

# Optional: External hospital verification API (ABDM)
ABDM_API_URL=https://api.ndhm.gov.in
ABDM_API_KEY=<optional-abdm-api-key>
```

### Common Scripts

```bash
npm run dev           # Start Next.js development server at http://localhost:3000
npm run lint          # Run ESLint (next/core-web-vitals)
npm test              # Run Vitest unit and integration tests
npm run test:coverage # Run Vitest with v8 coverage output in coverage/
npm run build         # Create and verify production build
npm start             # Start the production server after building
```

---

## 13. Live Demo and Screenshots

- **Project Showcase:** [breathline-project-showcase.vercel.app](https://breathline-project-showcase.vercel.app)

No dashboard screenshots are currently committed in this repository (only the static login illustration exists at `public/login.png`).

---

## 14. Limitations and Future Enhancements

### Current Limitations
- **AI endpoints are rule-based / simulated:** `/api/ai/openai-chat`, `/api/ai/smart-diagnosis`, `/api/ai/analyze-document`, and `/api/ai/patient-summary` do not connect to an external LLM or OCR engine.
- **Process-local rate limiting:** `lib/rateLimit.js` uses an in-memory `Map`, so counters reset on restart and do not coordinate across multiple instances.
- **Manual/hardware QR entry in scanner:** Camera-based QR decoding is not yet integrated into `app/dashboard/emergency/scanner/page.jsx`; tokens are entered manually or via a keyboard-wedge scanner.
- **Doctor verification document upload:** `POST /api/auth/doctor/verification/upload` validates file type/size and saves metadata, but does not yet stream verification files to Cloudinary.
- **Application-level field encryption helper unused automatically:** `lib/encryption.js` (`AES-256-GCM`) is implemented and unit-tested, but record fields are not automatically encrypted/decrypted in database hooks.
- **Notification read state:** `PATCH /api/auth/notifications` returns success without persisting read/unread status in MongoDB.
- **Duplicate access-request models:** Both `AccessRequest` and `PatientAccessRequest` exist in `models/` for different parts of the app.
- **Unused dependencies:** `next-auth`, `next-cloudinary`, and `@radix-ui/themes` are listed in `package.json` without active source imports.

### Future Enhancements
- Move rate limiting to a shared store (such as Redis/Upstash) for horizontal scaling.
- Integrate a browser camera QR scanning library into the emergency scanner UI.
- Stream doctor verification documents to Cloudinary with admin-only signed retrieval.
- Connect document analysis to an actual OCR/LLM pipeline with PHI redaction.
- Consolidate `AccessRequest` and `PatientAccessRequest` into a single schema.
- Persist notification read states and add session refresh/revocation tokens.
- Add end-to-end tests (e.g., Playwright) covering core patient, doctor, emergency, and admin flows.

---

## 15. Contributors

- **Vaibhav Gupta** — Full-stack development, system architecture, security hardening, automated testing, CI pipeline, and documentation.
