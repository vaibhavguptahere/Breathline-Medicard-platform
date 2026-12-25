# Breathline

[![CI](https://github.com/vaibhavguptahere/Breathline-Medicard-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/vaibhavguptahere/Breathline-Medicard-platform/actions/workflows/ci.yml)

A full-stack healthcare management platform built with **Next.js 15 (App Router, JavaScript)**, **MongoDB/Mongoose**, and **Cloudinary** that lets patients manage medical records, control time-limited doctor access, and share revocable emergency-only QR tokens with responders.

> **Disclaimer:** Breathline is a software project and does not replace licensed medical professionals. Built-in AI assistant endpoints use rule-based/template logic for demonstration and are informational only.

---

## Problem Statement

During medical emergencies, clinicians and responders often lack immediate access to critical patient context (allergies, medications, recent emergency records, and emergency contacts) because medical records are fragmented across providers. At the same time, unrestricted access to a patient's full medical history violates privacy. Breathline separates routine record sharing (request-and-approve, time-limited, revocable) from emergency QR access (strictly restricted to records flagged `isEmergencyVisible: true`).

---

## Implemented Features

### Patient Workflows
- Register and authenticate with email/password (`bcryptjs` with 12 salt rounds and HS256 JWTs).
- Create, list (paginated & filterable), view, update, and delete medical records.
- Upload validated medical documents (`PDF`, `JPG`, `PNG`, `WebP`, `TXT`, up to 10 MB, max 5 files per upload, magic-byte checked) to Cloudinary using `authenticated` delivery type.
- Download and view files via short-lived signed Cloudinary URLs.
- Generate time-limited (`1h`, `6h`, `12h`, `24h`, `48h`, `7d`), revocable emergency QR codes backed by persisted token hashes (`EmergencyQRToken`).
- Revoke active QR tokens individually or all at once.
- Share selected record categories with doctors (`read`, `write`, or `full`), approve/deny incoming doctor access requests, and revoke access at any time.

### Doctor Workflows
- Register with license metadata and submit verification documents (`DoctorVerification`).
- Optional license lookup against the NMC API with MongoDB caching (`DoctorVerificationCache`) and manual-review fallback.
- Request access to patient records, view authorized records, download/upload files when granted `write`/`full` permission, and monitor dashboard stats.

### Emergency Access Workflows
- Public emergency portal (`/emergency`) and authenticated responder scanner (`/dashboard/emergency/scanner`) calling `POST /api/auth/emergency/access`.
- Server-side QR validation checking signature (`HS256`), expiration, token type (`emergency`), malformed format, and DB revocation status.
- Restricted payload: returns only core profile details (`firstName`, `lastName`, `dateOfBirth`, `phone`, `emergencyContact`) and records with `metadata.isEmergencyVisible === true`. Excludes account email, password hash, home address, and non-emergency records.
- Emergency file access (`GET /api/files/{download,view,stream}/[fileId]?emergency=...`) strictly verifies that the QR token belongs to the record's patient **and** that the record is flagged emergency-visible.

### Administration & Observability
- Admin dashboard for doctor verification reviews, hospital/doctor verification cache management, patient access request oversight, and filterable security audit logs (`GET /api/admin/audit-logs`).
- Lightweight health-check endpoint (`GET /api/health`) reporting service status and MongoDB connectivity state.
- Structured JSON server-side logging (`lib/logger.js`) with request IDs (`X-Request-Id`) and automatic redaction of sensitive keys and JWT-shaped strings.
- Security headers configured in `next.config.mjs` (CSP, HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`).

---

## Tech Stack (Verified from Source)

| Layer | Technology |
| --- | --- |
| Framework | Next.js `15.5.9` (App Router, JavaScript), React `19` |
| Styling & UI | Tailwind CSS `4`, Radix UI primitives, Lucide icons, `sonner`, `vaul`, `qrcode.react` |
| Database | MongoDB via Mongoose `8.15.2` |
| File Storage | Cloudinary `2.8.0` (authenticated upload + time-limited signed URLs) |
| Authentication | `jsonwebtoken` (`HS256`), `bcryptjs` (12 salt rounds) |
| Telemetry | `@vercel/analytics`, `@vercel/speed-insights` |
| Testing | Vitest `5.1.2` + `@vitest/coverage-v8` |
| Linting & CI | ESLint `9` (`eslint-config-next`), GitHub Actions (`.github/workflows/ci.yml`) |

---

## System Architecture

```text
Browser (Next.js App Router Pages + React Context + Error Boundaries)
        │
        ▼
Next.js Route Handlers (app/api/**)
  ├─ Middleware (middleware/auth.js): JWT auth, token-type separation, RBAC
  ├─ Cross-cutting helpers (lib/): validation, rateLimit, errors, logger, retry
  └─ Service Layer (lib/services/):
       ├─ authService.js            (register, login, password change)
       ├─ medicalRecordService.js   (ownership, permissions, uploads, signed URLs)
       ├─ emergencyAccessService.js (QR issuance, revocation, restricted access)
       └─ auditService.js           (sanitized AuditLog & AccessLog persistence)
        │
        ├─► MongoDB (Mongoose models in models/)
        ├─► Cloudinary (authenticated medical document storage)
        └─► External APIs (optional NMC / ABDM lookups with AbortSignal timeout & retry)
```

---

## Authentication & Authorization Workflow

1. **Login / Register** (`POST /api/auth/login`, `POST /api/auth/register`):
   - Emails are trimmed and lowercased; passwords require 8–128 chars with at least one letter and one number.
   - Self-registration is restricted to `patient`, `doctor`, and `emergency`. Attempts to self-register as `admin` return `403`.
   - Issued session JWTs use `HS256` with claim `type: 'auth'` and expire in `7d`.
2. **Bearer Verification** (`middleware/auth.js`):
   - `verifyAuthToken` strictly rejects tokens where `type === 'emergency'`, preventing emergency QR codes from being replayed as account sessions.
   - Verifies that the referenced user still exists and has `isActive === true`.
3. **RBAC & Resource Ownership**:
   - Every protected route enforces role checks (`requireAuth(req, allowedRoles)`).
   - Medical record endpoints verify patient ownership, active non-expired doctor permissions (including `read` vs `write`/`full` level), or `isEmergencyVisible: true` for emergency access.
   - Administrative endpoints (`setup-admin`, `seed-hospitals`, `POST /api/hospitals`, `audit-logs`, verification reviews) require verified `admin` privileges or an environment-configured `ADMIN_SETUP_TOKEN` (for bootstrap only).

---

## QR Emergency Access Workflow

1. Patient calls `POST /api/auth/patient/emergency-qr` with an allowlisted expiry (`1h`, `6h`, `12h`, `24h`, `48h`, `7d`).
2. Server generates a UUID `jti`, signs an `HS256` JWT with `{ userId, type: 'emergency', jti }`, and persists only its **SHA-256 hash** (`tokenHash`) and metadata in `EmergencyQRToken`.
3. When scanned via `POST /api/auth/emergency/access` (rate-limited):
   - Verifies JWT format, signature, `type === 'emergency'`, expiration, and database revocation status (`revokedAt === null`).
   - Returns strictly emergency-visible medical records and essential contact fields.
   - Logs access in `AccessLog` (referencing `emergencyTokenId` only—never raw tokens) and `AuditLog`.
4. Patient can revoke a specific QR token or all active tokens via `DELETE /api/auth/patient/emergency-qr`.

---

## Database Design Decisions

- **User** (`models/User.js`): Single collection with role-discriminated `profile` fields (`patient`, `doctor`, `emergency`, `admin`).
- **MedicalRecord** (`models/MedicalRecord.js`): Embeds file metadata (including `cloudinaryPublicId` and `storageAccessType`) and doctor `accessPermissions` (`doctorId`, `granted`, `grantedAt`, `expiresAt`, `accessLevel`) for single-document authorization checks.
- **EmergencyQRToken** (`models/EmergencyQRToken.js`): Stores hashed tokens with `jti`, `revokedAt`, `useCount`, and a TTL index purging records 30 days after expiry.
- **AuditLog** (`models/AuditLog.js`) & **AccessLog** (`models/AccessLog.js`): Indexed by `action`, `actorId`, `patientId`, and `timestamp` for admin oversight and access history without storing raw secrets or tokens.
- **DoctorVerificationCache / HospitalVerificationCache**: TTL-indexed (1 year) caches for optional external NMC/ABDM verification lookups.

---

## Security Decisions & Trade-offs

- **Fail-closed secrets in production**: `lib/auth.js` and `lib/encryption.js` throw in `NODE_ENV=production` if `JWT_SECRET` or `ENCRYPTION_KEY` is missing.
- **Encryption fix**: `lib/encryption.js` uses `aes-256-gcm` with a random 12-byte IV and authentication tag (`iv:authTag:ciphertext`), replacing legacy deprecated `createCipher`/`createDecipher`.
- **Rate limiting**: Implemented as an in-memory fixed-window limiter (`lib/rateLimit.js`) covering auth, emergency access, QR generation, AI chat, and verification routes. *Trade-off:* resets on restart and does not coordinate across multiple serverless/container instances (use Redis/Upstash in multi-instance production).
- **Document storage**: New uploads default to Cloudinary `authenticated` delivery with 5-minute signed download URLs (`getSignedFileUrl`). Legacy `upload` records remain readable via signed URLs for backward compatibility.
- **Audit logging resilience**: `recordAuditEvent` redacts sensitive keys and catches persistence errors so transient audit DB outages do not take down clinical/emergency workflows; failures are emitted to structured stderr logs.

---

## API Documentation

Full OpenAPI 3.1 specification (paths, methods, auth, roles, status codes, and synthetic examples):

- [`docs/openapi.yaml`](docs/openapi.yaml)

Key endpoints:
- `GET /api/health`
- `POST /api/auth/register`, `POST /api/auth/login`
- `GET|POST /api/auth/patient/records`, `GET|PUT|DELETE /api/auth/patient/records/[recordId]`
- `POST /api/auth/patient/upload`, `GET /api/auth/patient/records/[recordId]/download`
- `POST|DELETE /api/auth/patient/emergency-qr`, `POST /api/auth/emergency/access`
- `GET /api/files/{download,view,stream}/[fileId]`
- `GET /api/admin/audit-logs`, `POST /api/admin/setup-admin`

---

## Local Installation

```bash
git clone https://github.com/vaibhavguptahere/Breathline-Medicard-platform.git
cd Breathline-Medicard-platform
npm ci
# Create .env.local with the variables listed below
npm run dev
```

App runs at `http://localhost:3000`.

### Required Environment Variables

Create a `.env.local` file (never commit real secrets):

```env
# Database
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/<dbname>

# Security (required in production)
JWT_SECRET=<generate-a-long-random-secret>
ENCRYPTION_KEY=<generate-a-32-byte-random-secret>

# Cloudinary document storage
CLOUDINARY_CLOUD_NAME=<your-cloud-name>
CLOUDINARY_API_KEY=<your-api-key>
CLOUDINARY_API_SECRET=<your-api-secret>

# Optional: Initial admin bootstrap (disabled unless ADMIN_SETUP_TOKEN is set)
ADMIN_SETUP_TOKEN=<one-time-random-setup-token>
ADMIN_EMAIL=<admin-email@example.com>
ADMIN_PASSWORD=<strong-password-min-8-chars-with-letter-and-number>
ADMIN_NAME=Admin

# Optional: External hospital verification API
ABDM_API_URL=https://api.ndhm.gov.in
ABDM_API_KEY=<optional-abdm-api-key>
```

---

## Testing & Verification

Run tests, coverage, linting, and production build locally:

```bash
npm test              # Run Vitest unit and integration suite
npm run test:coverage # Run tests with v8 coverage report
npm run lint          # Run ESLint (next/core-web-vitals)
npm run build         # Verify Next.js production build
```

All tests mock MongoDB, Cloudinary, and external APIs and run against isolated synthetic test data.

### Verified Test & Coverage Results

Latest local verification run (`vitest run --coverage`):

- **Test Files:** 6 passed (6)
- **Tests:** 58 passed (58)
- **ESLint:** 0 warnings, 0 errors (`next lint`)
- **Production Build:** Passed (`next build`, 71/71 pages generated)

| Metric | Coverage (`lib/**`, `middleware/**`) |
| --- | --- |
| Statements | **80.21%** (527/657) |
| Branches | **73.13%** (520/711) |
| Functions | **90.52%** (86/95) |
| Lines | **81.80%** (517/632) |

---

## Known Limitations

- **AI endpoints are rule-based / simulated**: `/api/ai/openai-chat`, `/api/ai/smart-diagnosis`, `/api/ai/analyze-document`, and `/api/ai/patient-summary` do not call an external LLM or OCR engine; they return keyword-matched or template responses.
- **In-memory rate limiting**: Rate limits (`lib/rateLimit.js`) are process-local and reset on server restart; a shared store (e.g., Redis) is needed for multi-instance production deployments.
- **Camera QR scanning UI**: The scanner button in `app/dashboard/emergency/scanner/page.jsx` is a UI placeholder; tokens are currently entered/pasted manually or supplied by a hardware scanner.
- **Doctor verification document upload**: `POST /api/auth/doctor/verification/upload` validates file type/size and records document metadata, but does not yet stream verification documents to Cloudinary.
- **Notification read state**: `PATCH /api/auth/notifications` acknowledges updates without persisting read/unread flags to MongoDB.
- **Unused dependencies in `package.json`**: `next-auth`, `next-cloudinary`, and `@radix-ui/themes` are currently not imported anywhere in source code.

---

## Future Enhancements

- Replace in-memory rate limiting with Redis/Upstash for horizontal scaling.
- Integrate a browser camera QR scanning library (e.g., `html5-qrcode`) into the emergency scanner.
- Upload doctor verification documents directly to Cloudinary with admin-only signed retrieval.
- Integrate a real OCR/LLM pipeline with strict PHI redaction for document analysis.
- Persist notification read states and add session token revocation / refresh tokens.
- Expand end-to-end tests (e.g., Playwright) covering patient, doctor, emergency, and admin UI flows.

---

## Team

**Team Omega** — IIT Roorkee E-Summit 2025
- **Vaibhav Gupta** – Full Stack Developer & System Architect
