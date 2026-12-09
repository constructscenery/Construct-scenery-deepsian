# CS HQ — Complete Postman API Testing Guide
## Sequence-wise, per role, as the website actually works

---

## ⚠️ DATABASE SETUP (Run Once Before Testing)

Schema is now managed by **TypeORM migrations**. Run from the `backend/` folder:

```bash
cd backend
npm run migration:run
```

This runs all migrations against the Render PostgreSQL database:
- **Migration 1** — Creates all tables, indexes, and triggers
- **Migration 2** — Creates the normalised `cost_plus_budget_lines` table
- **Migration 3** — Creates the `password_reset_otps` table (OTP-based password reset)

If you need to check which migrations have run:
```bash
npm run migration:show
# [X] = applied  [ ] = pending
```

> ⚠️ **Encryption key** — `.env` already has `ENCRYPTION_KEY` set. Sensitive crew fields (bank details, address, emergency phone) are encrypted at rest but returned as **plaintext in API responses** — no change to how you test.

---

## STEP 1 — POSTMAN ENVIRONMENT SETUP

### Finance: Historical Cost Reports

All three authenticated roles can list, upload, view, and soft-delete stored reports.
Every request requires the normal Bearer token.

| Method | Route | Request / response |
|---|---|---|
| GET | `/api/cost-reports/historical` | Array of report metadata; optional `search` (production name), `report_type`, `date_from`, `date_to` filters |
| POST | `/api/cost-reports/historical/upload` | Multipart: `production_id` OR `production_name`, `report_date` (YYYY-MM-DD), `report_type`, optional `is_legacy` (`true`/`false`), `file` (PDF, maximum 25 MB); returns metadata (201) |
| GET | `/api/cost-reports/historical/:reportId/view` | Authenticated inline PDF stream, with private/no-store caching |
| DELETE | `/api/cost-reports/historical/:reportId` | Remove report from Finance (204); retain its metadata and PDF |
| DELETE | `/api/productions/:id` | Remove an archived production (204); retain all linked business records and files |

Report types: `type1` = On a Price; `type2` = Cost Plus. Both manual and
automatic reports always specify one of these types. Sources are `automatic`
and `manual_upload`. Date filters are inclusive; invalid dates/types return 400.

Metadata: `id`, `production_id` (null when a name is entered manually), `production_name`,
`report_type`, `source`, `is_legacy`, `report_date` (YYYY-MM-DD), `file_name`, `file_size`,
`file_mime_type`, `created_at`. Storage URLs and keys are not returned.

Uploads can select an existing active or archived production, or enter a name
manually. A selected `production_id` must be a valid UUID for an undeleted
production; the server snapshots its current name and ignores any supplied name.
Missing/deleted selections return 404. Without an ID, a nonblank name of at most
200 characters is required. `is_legacy` is independent of report type and source;
it defaults to false, accepts only true/false, and is displayed as a Legacy label.
Existing reports and automatic captures default to non-legacy; no historical
classification is inferred from report dates or upload source.

The existing production completion and archive endpoints now store a final,
unfiltered PDF using the production's contract type. Status, audit entry, and
report metadata commit together; PDF generation/storage failure rolls back the
status change. Archiving after completion reuses the existing automatic report.
Concurrent transaction conflicts return 409; refresh before retrying. If the
database connection fails during COMMIT and the outcome cannot be confirmed,
the API returns 503 and preserves the PDF rather than risking deletion of a
committed report. Refresh both the production and Finance archive before retrying.
The server logs the production ID and storage key for reconciliation; an
uncommitted upload may remain in storage in this exceptional case.
New productions accept only `pre_production` (default) or `active_build` as
their initial status. Other initial statuses return 400; use the lifecycle
actions to complete or archive a production and capture its report.
Rollback/recompletion also preserves that first stored report without replacing it.
Report PDFs and production names are intentional immutable snapshots, not live
views of the production. There are no edit or replace endpoints.

Deletion sets `deleted_at`; it does not erase database rows or S3 files. Deleted
reports are excluded from Finance searches and return 404 on view/repeat delete.
Deleted productions are excluded from production lists (including archived lists)
and their production routes return 404. Active productions cannot be deleted (409).
The production and report delete controls are independent: deleting a production
leaves its Finance reports visible; deleting a report leaves its production intact.
Deleted automatic reports continue to count for deduplication and are not recreated
by completion/archive. There is no in-app restore action. Rolling back the
soft-deletion migration removes deletion markers and makes retained records visible.

Test both contract types: complete a strike-stage production with
`checklist_confirmed: true`, verify its historical report, then archive and verify
the same report ID remains. Manual uploads do not require a registered production.
Automatic capture applies to completion/archive actions after deployment;
previously archived productions are not regenerated or backfilled automatically.

### Building and Freelancer Documents

All three authenticated roles can manage attachments. Save the building or
freelancer first, then use its Documents button. Files supported: PDF, JPEG,
and PNG, up to 25 MB per file. Multiple attachments may be added individually.

Use either base path:
- `/api/buildings/:id/documents`
- `/api/crew/freelancers/:id/documents`

| Method | Path | Request / response |
|---|---|---|
| GET | Base path | Array of document metadata |
| POST | Base path | Multipart form-data with `file`; returns metadata (201) |
| GET | Base path + `/:docId/view` | Authenticated inline file stream |
| DELETE | Base path + `/:docId` | Deletes stored file and metadata (204) |

Metadata fields: `id`, `file_name`, `file_size` (bytes), `file_mime_type`,
`uploaded_by`, and `uploaded_at`. Storage keys and public URLs are not exposed.
Viewing requires a Bearer token; the UI fetches a private blob for preview and
download. Deleting a document always scopes it to its parent record. Missing
records/documents return 404; malformed UUIDs and invalid files return 400.

If storage deletion fails, metadata remains available for retry. Deleting a
building or freelancer with attachments returns 409: delete its documents first.
The file preview, download, and delete actions remain available for freelancers
whose call priority is Never call; only call/email actions are disabled.

### Crew Database: Freelancers

Freelancers are a separate contact directory, not payroll crew records. All three
authenticated roles have full access to the following routes:

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/crew/freelancers` | List contacts |
| POST | `/api/crew/freelancers` | Create a contact |
| PATCH | `/api/crew/freelancers/:id` | Update only supplied fields |
| DELETE | `/api/crew/freelancers/:id` | Permanently delete a contact (204) |

Example JSON body:

```json
{
  "full_name": "Alex Example",
  "email": "alex@example.test",
  "phone": "+44 7700 900123",
  "skills": "Carpentry, scenic construction",
  "notes": "Available next week",
  "is_favourite": false,
  "call_priority": "backup"
}
```

Only `full_name` is required. Optional text fields may be cleared using `null`
or an empty string. Phone and notes are AES-256-GCM encrypted at rest and
decrypted in authenticated responses. Do not put private addresses or phone
numbers in the unencrypted name, email, or skills fields.

Call priorities: `first_call` (green), `backup` (amber, default), `never_call`
(red). Never call keeps the contact but disables the directory's call and email
actions. Changing back to First call or Backup re-enables them when the relevant
contact detail is present. Favourite is an independent boolean, default `false`.

List/create/update responses contain the contact fields plus `id`, `created_at`,
and `updated_at`. Invalid fields or IDs return 400; missing update/delete targets
return 404. Invalid priorities and non-boolean favourites are rejected.
The UI provides search (including decrypted phone/notes), favourite filtering,
priority filtering, editing, and confirmed deletion. Contacts do not appear in
timesheets or payroll and do not send emails automatically.

### Health & Safety: Insurance Expiry and Public Access

All three authenticated roles can upload and edit insurance certificates.
The existing `/api/safety-health` URLs are unchanged.

- `POST {{baseUrl}}/api/safety-health/upload`: multipart form-data with `document_type=insurance` and a PDF `file`.
- `PUT {{baseUrl}}/api/safety-health/:id`: multipart form-data; the file is optional when editing expiry or alert settings.

| Field | Value | Default |
|---|---|---|
| `expiry_date` | Valid `YYYY-MM-DD`; empty string clears the date | `null` |
| `reminder_enabled` | `true` or `false` | `true` |
| `reminder_days` | Integer from 0 to 365 | `30` |

Authenticated list, upload, and edit responses include these three fields.
Public certificate listings also include `expiry_date`, but not email alert settings.
Invalid dates, booleans, or reminder intervals return HTTP 400.

Insurance with no expiry shows N/A; expired insurance shows Non-compliant;
insurance expiring within 30 days shows Due soon, otherwise Compliant.
Vehicle overall status is `none` (displayed as N/A) when insurance renewal is
unset, unless a configured MOT or tax deadline requires an overdue/due-soon warning.

The existing asset reminder job runs daily at 07:30 UTC and also checks active
insurance certificates. It emails active managing directors and construction
coordinators once per certificate expiry date when inside the chosen lead time
(including overdue dates). Disabled alerts and missing dates are skipped.
Changing the expiry date allows a new reminder for that renewal. The backend
must remain running and AWS SES must be configured for delivery.

Public directory: `/public/safety-health` on the frontend, without authentication.
Public API: `GET {{baseUrl}}/api/public/safety-health`.
Public PDF: `GET {{baseUrl}}/api/public/safety-health/:token`.

#### Email a package of H&S documents (Dec 2026)

**POST** `{{baseUrl}}/api/safety-health/email` — MD, Accountant and Coordinator only (guest → 403)
**Body: form-data**

| Key | Value | Type |
|---|---|---|
| `to` | `client@studio.com, other@studio.com` (comma/semicolon separated) | Text |
| `cc` | optional | Text |
| `subject` | `H&S pack` (required, max 200) | Text |
| `message` | plain text; line breaks kept | Text |
| `document_ids` | `["<safety_health_documents.id>", ...]` from the H&S library | Text |
| `files` | up to 10 extra PDF / Word / JPG / PNG files (not stored) | File |

**Expected — 200:** `{ "message": "Email sent", "recipients": [...], "attachments": ["Safety Management Plan.pdf", ...] }`. Replies go to the sender's own email address and the send is written to the audit log.
**400:** no recipient, an invalid email, more than 20 recipients, missing subject, no attachment, an unknown document, a file type that isn't allowed, or attachments over 20 MB in total. **502:** the email service refused the message (reason included).
Directory and certificate QR dialogs offer a 1024px PNG download, Copy link,
and Share (native file/link sharing where supported, copy-link fallback otherwise).

### Create a new Environment called `CS HQ Local`

| Variable | Initial Value | Description |
|---|---|---|
| `baseUrl` | `http://localhost:6000` | API base URL |
| `accessToken` | *(empty)* | Set automatically by login test scripts |
| `refreshToken` | *(empty)* | Set automatically by login test scripts |
| `mdToken` | *(empty)* | MD's access token |
| `accountantToken` | *(empty)* | Accountant's access token |
| `coordinatorToken` | *(empty)* | Coordinator's access token |
| `productionId` | *(empty)* | Set by create production response |
| `setId` | *(empty)* | Set by create set response |
| `crewId1` | *(empty)* | Carpenter crew member |
| `crewId2` | *(empty)* | Scenic Painter crew member |
| `poId` | *(empty)* | Purchase Order ID |
| `timesheetId` | *(empty)* | Timesheet ID |
| `payRunId` | *(empty)* | Pay Run ID |
| `forecastId` | *(empty)* | Forecast ID |
| `catalogueItemId` | *(empty)* | Supplier catalogue item |
| `docId` | *(empty)* | Crew document ID |

### Auth Header Setup (for ALL protected requests)
In Postman: **Authorization tab → Bearer Token → `{{accessToken}}`**  
Or manually add Header: `Authorization: Bearer {{accessToken}}`

---

## STEP 2 — START THE SERVER

```bash
cd backend
node Server.js
# Should print: CS HQ API — Running on Port 6000
```

---

## ═══════════════════════════════════════════════
## PHASE 1: AUTHENTICATION
### Who: Everyone | Public routes (no token needed)
## ═══════════════════════════════════════════════

---

### 1.1 — Sign Up: Managing Director

**POST** `{{baseUrl}}/api/auth/signup`  
**Headers:** `Content-Type: application/json`  
**Body (raw JSON):**
```json
{
  "email": "warren@constructionalscenery.co.uk",
  "password": "SecurePass123!",
  "full_name": "Warren Mitchell",
  "role": "managing_director"
}
```

**Expected Response — 201:**
```json
{
  "message": "User created successfully",
  "user": {
    "id": "uuid-here",
    "email": "warren@constructionalscenery.co.uk",
    "full_name": "Warren Mitchell",
    "role": "managing_director"
  }
}
```

---

### 1.2 — Sign Up: Construction Accountant

**POST** `{{baseUrl}}/api/auth/signup`  
**Body:**
```json
{
  "email": "sarah@constructionalscenery.co.uk",
  "password": "SecurePass123!",
  "full_name": "Sarah Thompson",
  "role": "construction_accountant"
}
```

**Expected: 201 Created**

---

### 1.3 — Sign Up: Construction Coordinator

**POST** `{{baseUrl}}/api/auth/signup`  
**Body:**
```json
{
  "email": "james@constructionalscenery.co.uk",
  "password": "SecurePass123!",
  "full_name": "James O'Brien",
  "role": "construction_coordinator"
}
```

**Expected: 201 Created**

---

### 1.4 — Login as Managing Director ⭐ (captures token)

**POST** `{{baseUrl}}/api/auth/login`  
**Body:**
```json
{
  "email": "warren@constructionalscenery.co.uk",
  "password": "SecurePass123!"
}
```

**Expected Response — 200:**
```json
{
  "access_token": "eyJhbGci...",
  "refresh_token": "uuid-v4-string",
  "expires_in": 3600,
  "user": {
    "id": "uuid",
    "email": "warren@constructionalscenery.co.uk",
    "full_name": "Warren Mitchell",
    "role": "managing_director"
  }
}
```

**📌 Postman Tests tab script — paste this to auto-save all 3 tokens:**
```javascript
const r = pm.response.json();
if (r.access_token) {
    pm.environment.set("accessToken", r.access_token);
    pm.environment.set("refreshToken", r.refresh_token);
    pm.environment.set("mdToken", r.access_token);
}
```

---

### 1.5 — Login as Accountant (save token)

**POST** `{{baseUrl}}/api/auth/login`  
**Body:**
```json
{
  "email": "sarah@constructionalscenery.co.uk",
  "password": "SecurePass123!"
}
```

**Postman Tests tab:**
```javascript
const r = pm.response.json();
if (r.access_token) pm.environment.set("accountantToken", r.access_token);
```

---

### 1.6 — Login as Coordinator (save token)

**POST** `{{baseUrl}}/api/auth/login`  
**Body:**
```json
{
  "email": "james@constructionalscenery.co.uk",
  "password": "SecurePass123!"
}
```

**Postman Tests tab:**
```javascript
const r = pm.response.json();
if (r.access_token) pm.environment.set("coordinatorToken", r.access_token);
```

---

### 1.7 — Get My Profile

**GET** `{{baseUrl}}/api/auth/me`  
**Auth:** Bearer `{{accessToken}}` (currently MD)

**Expected — 200:**
```json
{
  "user": {
    "id": "uuid",
    "email": "warren@constructionalscenery.co.uk",
    "role": "managing_director",
    "full_name": "Warren Mitchell"
  }
}
```

---

### 1.8 — Refresh Token

**POST** `{{baseUrl}}/api/auth/refresh`  
**Body:**
```json
{
  "refresh_token": "{{refreshToken}}"
}
```

**Expected — 200:** Returns a new `access_token` and a new `refresh_token` (old one is invalidated)

**Postman Tests:**
```javascript
const r = pm.response.json();
if (r.access_token) {
    pm.environment.set("accessToken", r.access_token);
    pm.environment.set("refreshToken", r.refresh_token);
    pm.environment.set("mdToken", r.access_token);
}
```

---

### 1.9 — Forgot Password (Send OTP)

> ⚠️ Requires SMTP configured in `.env` (`SMTP_USER`, `SMTP_PASS`)

**POST** `{{baseUrl}}/api/auth/forgot-password`  
**Headers:** `Content-Type: application/json`  
**Body:**
```json
{
  "email": "warren@constructionalscenery.co.uk"
}
```

**Expected — 200:**
```json
{ "message": "If that email is registered, an OTP has been sent." }
```
> Returns the same message whether email exists or not (prevents user enumeration).  
> OTP is a 6-digit number, valid for **15 minutes**. Check the email inbox.

---

### 1.10 — Verify OTP

**POST** `{{baseUrl}}/api/auth/verify-otp`  
**Body:**
```json
{
  "email": "warren@constructionalscenery.co.uk",
  "otp": "123456"
}
```

**Expected — 200:**
```json
{ "message": "OTP verified" }
```

**Failure (wrong/expired OTP) — 400:**
```json
{ "error": "Invalid or expired OTP" }
```

---

### 1.11 — Reset Password

**POST** `{{baseUrl}}/api/auth/reset-password`  
**Body:**
```json
{
  "email": "warren@constructionalscenery.co.uk",
  "otp": "123456",
  "new_password": "NewSecurePass456!"
}
```

**Expected — 200:**
```json
{ "message": "Password reset successfully" }
```

> On success: password is updated, all existing refresh tokens for this user are invalidated. Login again with the new password.

---

## ═══════════════════════════════════════════════
## PHASE 2: PRODUCTIONS (Module 7)
### Who: MD + Coordinator can create/edit | Accountant read-only
## ═══════════════════════════════════════════════

> Set `{{accessToken}}` = `{{mdToken}}` before this phase

---

### 2.1 — Create Production

**POST** `{{baseUrl}}/api/productions`  
**Auth:** Bearer `{{accessToken}}`  
**Body:**
```json
{
  "name": "The Dark Knight — Season 2",
  "production_company": "Warner Bros UK",
  "production_designer": "Eve Stewart",
  "production_type": "TV Series",
  "start_date": "2026-06-01",
  "end_date": "2026-11-30",
  "contract_type": "cost_plus",
  "status": "pre_production"
}
```

**Expected — 201:**
```json
{
  "id": "prod-uuid",
  "name": "The Dark Knight — Season 2",
  "contract_type": "cost_plus",
  "status": "pre_production",
  ...
}
```

**📌 Postman Tests:**
```javascript
const r = pm.response.json();
if (r.id) pm.environment.set("productionId", r.id);
```

---

### 2.2 — Create a Second Production (On-a-Price)

**POST** `{{baseUrl}}/api/productions`  
**Body:**
```json
{
  "name": "Bridgerton S4",
  "production_company": "Shondaland / Netflix",
  "production_designer": "Alice Normington",
  "production_type": "SVOD",
  "start_date": "2026-07-01",
  "end_date": "2026-12-15",
  "contract_type": "on_a_price",
  "status": "pre_production"
}
```

---

### 2.3 — Get All Productions

**GET** `{{baseUrl}}/api/productions`  
**Expected:** Array of productions

---

### 2.4 — Get Single Production

**GET** `{{baseUrl}}/api/productions/{{productionId}}`  
**Expected:** Full production object

---

### 2.5 — Update Production Status

**PUT** `{{baseUrl}}/api/productions/{{productionId}}`  
**Body:**
```json
{
  "status": "active_build"
}
```

---

### 2.6 — Add Sets to Production

**POST** `{{baseUrl}}/api/productions/{{productionId}}/sets`  
**Body:**
```json
{
  "set_number": "SET-001",
  "set_name": "Wayne Manor — Great Hall",
  "shoot_week": "W/E 2026-08-02",
  "handover_date": "2026-07-28",
  "completion_status": "not_started",
  "notes": "Full gothic interior with chandelier rig"
}
```

**📌 Postman Tests:**
```javascript
const r = pm.response.json();
if (r.id) pm.environment.set("setId", r.id);
```

---

### 2.7 — Add Second Set

**POST** `{{baseUrl}}/api/productions/{{productionId}}/sets`  
**Body:**
```json
{
  "set_number": "SET-002",
  "set_name": "Gotham Police Station",
  "shoot_week": "W/E 2026-08-16",
  "handover_date": "2026-08-12",
  "completion_status": "not_started"
}
```

---

### 2.8 — Update Set Status

**PUT** `{{baseUrl}}/api/productions/{{productionId}}/sets/{{setId}}`  
**Body:**
```json
{
  "completion_status": "in_progress",
  "notes": "Timber frame complete, dressing underway"
}
```

---

### 2.9 — Get All Sets

**GET** `{{baseUrl}}/api/productions/{{productionId}}/sets`  
**Expected:** Array of sets

---

### 2.10 — Get Production Documents

**GET** `{{baseUrl}}/api/productions/{{productionId}}/documents`  
**Expected:** Empty array initially

---

### 2.11 — Upload Production Document

**POST** `{{baseUrl}}/api/productions/{{productionId}}/documents`  
**Auth:** Bearer `{{accessToken}}`  
**Body: form-data (not JSON!)**

| Key | Value | Type |
|---|---|---|
| `file` | *(choose a PDF from your machine)* | File |
| `document_type` | `shooting_schedule` | Text |

**Expected — 201:**
```json
{
  "id": "doc-uuid",
  "file_url": "http://localhost:5000/uploads/filename.pdf",
  "file_name": "filename.pdf",
  "document_type": "shooting_schedule"
}
```

---

## ═══════════════════════════════════════════════
## PHASE 3: CREW DATABASE (Module 2)
### Who: MD + Accountant + Coordinator can all create/edit
## ═══════════════════════════════════════════════

---

### 3.1 — Get Available Trades

**GET** `{{baseUrl}}/api/crew/trades`  
**Expected:**
```json
{
  "bectu": {
    "Carpenters": ["HOD", "Supervisor", "Chargehand", "Carpenter"],
    "Machinists": ["HOD", "Supervisor", "Chargehand", "Machinist"],
    "Stagehands": ["HOD", "Supervisor", "Chargehand", "Stagehand NVQ/BLSS", "Stagehand"],
    "Riggers": ["HOD", "Supervisor", "Chargehand", "Rigger"],
    "Scenic Painters": ["HOD", "Supervisor", "Chargehand", "Painter"],
    "...": "..."
  },
  "non_bectu": ["Construction Accountant", "Construction Coordinator", "Construction Manager", "Luton Driver"]
}
```

---

### 3.2 — Create Crew Member (Carpenter, PAYE)

**POST** `{{baseUrl}}/api/crew`  
**Body:**
```json
{
  "first_name": "Tom",
  "last_name": "Hargreaves",
  "date_of_birth": "1985-03-14",
  "home_address": "42 Beech Lane, Slough, SL1 3PP",
  "employment_status": "paye",
  "crew_trade": "Carpenters",
  "crew_rank": "Carpenter",
  "paye_withholding_rate": 20,
  "email": "tom.hargreaves@email.com",
  "account_name": "T Hargreaves",
  "account_number": "12345678",
  "sort_code": "20-14-56",
  "emergency_contact_name": "Linda Hargreaves",
  "emergency_contact_relationship": "Spouse",
  "emergency_contact_phone": "07700900123",
  "primary_phone": "07700900456",
  "secondary_phone": null,
  "supporting_doc_passport": true,
  "supporting_doc_pli": false
}
```
> Dec 2026: `primary_phone` and `secondary_phone` are optional and encrypted at rest. `supporting_doc_passport` and `supporting_doc_pli` are the "Supporting Docs" tick boxes (default `false`).

**Expected — 201:**
```json
{
  "id": "crew-uuid",
  "crew_number": "CSC-0001",
  "first_name": "Tom",
  "last_name": "Hargreaves",
  ...
}
```

**📌 Postman Tests:**
```javascript
const r = pm.response.json();
if (r.id) pm.environment.set("crewId1", r.id);
```

---

### 3.3 — Create Crew Member (Scenic Painter, Self-Employed)

**POST** `{{baseUrl}}/api/crew`  
**Body:**
```json
{
  "first_name": "Maya",
  "last_name": "Chen",
  "date_of_birth": "1990-07-22",
  "home_address": "18 Osborne Road, Pinner, HA5 2DP",
  "employment_status": "self_employed",
  "crew_trade": "Scenic Painters",
  "crew_rank": "Painter",
  "paye_withholding_rate": 0,
  "company_name": "Chen Scenic Ltd",
  "company_registration_number": "13456789",
  "vat_registration_number": "GB123456789",
  "email": "maya@chenscenic.co.uk",
  "account_name": "Chen Scenic Ltd",
  "account_number": "87654321",
  "sort_code": "30-91-45",
  "emergency_contact_name": "David Chen",
  "emergency_contact_relationship": "Father",
  "emergency_contact_phone": "07700900456"
}
```

**📌 Postman Tests:**
```javascript
const r = pm.response.json();
if (r.id) pm.environment.set("crewId2", r.id);
```

---

### 3.4 — Get All Crew

**GET** `{{baseUrl}}/api/crew`  
**Optional query params:** `?trade=Carpenters` or `?search=Tom`. Search matches every word, so a full name works too: `?search=Tom Hargreaves`.

---

### 3.5 — Get Single Crew Member

**GET** `{{baseUrl}}/api/crew/{{crewId1}}`

---

### 3.6 — Link Crew to Production (IMPORTANT — required before timesheets!)

**POST** `{{baseUrl}}/api/crew/{{crewId1}}/productions`  
**Body:**
```json
{
  "production_id": "{{productionId}}",
  "start_date": "2026-06-01",
  "end_date": "2026-11-30"
}
```

**Expected — 201:**
```json
{
  "id": "junction-uuid",
  "crew_member_id": "crew-uuid",
  "production_id": "prod-uuid",
  ...
}
```

---

### 3.7 — Link Painter to Same Production

**POST** `{{baseUrl}}/api/crew/{{crewId2}}/productions`  
**Body:**
```json
{
  "production_id": "{{productionId}}",
  "start_date": "2026-07-01",
  "end_date": "2026-11-30"
}
```

---

### 3.8 — Upload Crew Document (Government ID)

**POST** `{{baseUrl}}/api/crew/{{crewId1}}/documents`  
**Body: form-data**

| Key | Value | Type |
|---|---|---|
| `file` | *(PDF, JPEG or PNG, max 25 MB)* | File |
| `context_type` | `crew_identity` (or `crew_contract` + `production_id`) | Text |
| `label` | `Passport` *(optional, max 100 characters)* | Text |

**Expected — 201:** the document row, including `label`. **400** if `context_type` is missing or invalid, or `label` is over 100 characters.

**📌 Postman Tests:**
```javascript
const r = pm.response.json();
if (r.id) pm.environment.set("docId", r.id);
```

---

### 3.9 — Delete Crew Document

**DELETE** `{{baseUrl}}/api/crew/{{crewId1}}/documents/{{docId}}`  
**Expected — 200:** `{ "message": "Document deleted" }`

---

### 3.10 — Update Crew Member

**PUT** `{{baseUrl}}/api/crew/{{crewId1}}`  
**Body:**
```json
{
  "sort_code": "20-14-57",
  "account_number": "12345679",
  "primary_phone": "07700900789",
  "supporting_doc_pli": true
}
```
> An empty `primary_phone` / `secondary_phone` clears it (stored as NULL).

> **VAT (Dec 2026):** a crew member is VAT registered when `employment_status` is `self_employed` **and** `vat_registration_number` is filled in; their timesheets then add 20% VAT and pay runs pay the total including VAT. When either field changes the VAT status, the response includes `vat_timesheets_updated` — the number of this person's open (not finalised) timesheets whose VAT was re-applied. Finalised timesheets and processed pay runs keep the amounts already agreed.

---

## ═══════════════════════════════════════════════
## PHASE 4: PURCHASE ORDERS (Module 1)
### Coordinator creates → MD approves | Accountant read-only + can attach invoices
## ═══════════════════════════════════════════════

> Switch to Coordinator: Set `{{accessToken}}` = `{{coordinatorToken}}`

---

### 4.1 — Create Purchase Order (Draft)

**POST** `{{baseUrl}}/api/purchase-orders`  
**Auth:** Bearer `{{coordinatorToken}}`  
**Body:**
```json
{
  "supplier_name": "Jewson Building Supplies",
  "supplier_email": "orders@jewson.co.uk",
  "supplier_address": "Unit 4, Western Rd, Bracknell, RG12 1RT",
  "date_of_po": "2026-06-03",
  "production_id": "{{productionId}}",
  "set_code": "SET-001",
  "account_code": "TIMBER-001",
  "description": "Structural timber 4x2 — Wayne Manor Great Hall (100 lengths)",
  "net_amount": 2450.00,
  "vat": 490.00,
  "gross_amount": 2940.00,
  "paid_from": "supplier_account"
}
```

**Expected — 201:**
```json
{
  "id": "po-uuid",
  "po_number": "CS-2026-0001",
  "status": "draft",
  ...
}
```

**📌 Postman Tests:**
```javascript
const r = pm.response.json();
if (r.id) pm.environment.set("poId", r.id);
```

---

### 4.2 — Update PO (while still draft)

**PUT** `{{baseUrl}}/api/purchase-orders/{{poId}}`  
**Body:**
```json
{
  "description": "Structural timber 4x2 — Wayne Manor Great Hall (120 lengths revised)",
  "net_amount": 2940.00,
  "vat": 588.00,
  "gross_amount": 3528.00
}
```

---

### 4.3 — Submit PO → Emails Supplier

**POST** `{{baseUrl}}/api/purchase-orders/{{poId}}/submit`  
**Body:** *(empty JSON `{}`)*

**Expected — 200:**
```json
{
  "message": "PO submitted",
  "po": { "status": "submitted", ... },
  "emailSent": true
}
```

> ⚡ If `supplier_email` was provided and SMTP is configured, supplier receives the PO by email.  
> Status changes from `draft` → `submitted`

---

### 4.4 — Get All POs

**GET** `{{baseUrl}}/api/purchase-orders`  
**Optional filters:** `?production_id={{productionId}}&status=submitted`

---

### 4.5 — Get Single PO

**GET** `{{baseUrl}}/api/purchase-orders/{{poId}}`

---

### 4.6 — Attach Supplier Invoice to PO

> Switch to Accountant: Set `{{accessToken}}` = `{{accountantToken}}`

**POST** `{{baseUrl}}/api/purchase-orders/{{poId}}/attach-invoice`  
**Body: form-data**

| Key | Value | Type |
|---|---|---|
| `file` | *(PDF invoice from supplier)* | File |

**Expected — 200:**
```json
{
  "message": "Invoice attached",
  "po": {
    "status": "invoice_received",
    "invoice_attachment_url": "http://localhost:5000/uploads/invoice_xxx.pdf",
    ...
  }
}
```

---

### 4.7 — Approve PO (MD only)

> Switch to MD: Set `{{accessToken}}` = `{{mdToken}}`

**POST** `{{baseUrl}}/api/purchase-orders/{{poId}}/approve`  
**Body:** *(empty `{}`)*

**Expected — 200:**
```json
{
  "message": "PO approved",
  "po": {
    "status": "approved",
    "approved_by": "warren-uuid",
    "approved_at": "2026-06-03T10:30:00Z",
    ...
  }
}
```

---

### 4.8 — Delete a Draft PO (Coordinator can delete)

> Switch to Coordinator: `{{accessToken}}` = `{{coordinatorToken}}`

First create a throwaway PO (POST /api/purchase-orders), then:  
**DELETE** `{{baseUrl}}/api/purchase-orders/<throwaway-po-id>`  
**Expected — 200:** `{ "message": "PO deleted" }`

---

### 4.9 — Bulk Download Actual Invoices / Receipts (ZIP)

**POST** `{{baseUrl}}/api/purchase-orders/bulk/invoices-zip`  
**Body:** `{ "ids": ["<po-uuid>", "<po-uuid>"] }` *(1–500 PO ids)*

**Expected — 200:** `application/zip` file (`PO_Invoices_<date>.zip`), one file per PO named `<PO number> - <original filename>`. If some files can't be read, a `MISSING_INVOICES.txt` lists them.  
**400** invalid/empty `ids` · **404** none of the selected POs have an invoice attached.

---

### 4.10 — Final Back Up PDF

**POST** `{{baseUrl}}/api/purchase-orders/bulk/final-backup`  
**Body:** `{ "ids": ["<po-uuid>", "<po-uuid>"] }` *(1–500 PO ids)*

**Expected — 200:** single `application/pdf` (`PO_Final_Backup_<date>.pdf`) ordered by PO number: PO PDF → Actual Invoice / Receipt, repeated per PO. Missing/unreadable invoices get a placeholder page.  
**400** invalid/empty `ids` · **404** POs not found.

---

### 4.11 — Additional PO Documents (any number) & Invoice Preview

- **GET** `{{baseUrl}}/api/purchase-orders/{{poId}}/documents` → `[{ id, file_name, file_size, file_mime_type, uploaded_by, uploaded_at }]` (newest first)
- **POST** `{{baseUrl}}/api/purchase-orders/{{poId}}/documents` — form-data `file` (PDF/JPEG/PNG, max 25 MB) → **201** document row
- **GET** `{{baseUrl}}/api/purchase-orders/{{poId}}/documents/<docId>/view` → file stream (inline)
- **DELETE** `{{baseUrl}}/api/purchase-orders/{{poId}}/documents/<docId>` → **204**
- **GET** `{{baseUrl}}/api/purchase-orders/{{poId}}/invoice/view` → actual invoice file stream (inline)

`GET /api/purchase-orders` rows now include `document_count` (number of additional documents).

---

### 4.12 — Revert, Void, Un-void & History

- **POST** `{{baseUrl}}/api/purchase-orders/{{poId}}/revert-to-draft` — approved → draft. Clears `approved_by`/`approved_at` and removes the PO's cost from the Cost Report until it is re-approved. **409** if not approved.
- **POST** `{{baseUrl}}/api/purchase-orders/{{poId}}/void` — Body: `{ "reason": "optional text (max 1000)" }`. Any non-voided status → `voided`; sets `voided_by`, `voided_at`, `void_reason`. If it was approved, its cost is removed from the Cost Report. The PO number is kept and never reused. **409** if already voided.
- **POST** `{{baseUrl}}/api/purchase-orders/{{poId}}/unvoid` — voided → draft (void fields cleared; the reason stays in history). **409** if not voided.
- **GET** `{{baseUrl}}/api/purchase-orders/{{poId}}/history` → `[{ id, action, details, created_at, user_name, user_role }]`, oldest first (e.g. `po_created`, `po_submitted`, `po_approved`, `po_reverted_to_draft`, `po_voided`, `po_unvoided`).

Voided POs cannot be edited, approved, or have their Pro Forma / Invoice changed (**403/400/409**).

---

## ═══════════════════════════════════════════════
## PHASE 5: TIMESHEETS (Module 3 — Part A)
### Accountant manages timesheets | Coordinator read-only
## ═══════════════════════════════════════════════

> Switch to Accountant: `{{accessToken}}` = `{{accountantToken}}`

---

### 5.1 — Create Timesheet for Carpenter (Week Ending Sunday)

**POST** `{{baseUrl}}/api/timesheets`  
**Body:**
```json
{
  "crew_member_id": "{{crewId1}}",
  "production_id": "{{productionId}}",
  "week_ending_date": "2026-07-05"
}
```

> ⚠️ Crew member must exist in the Crew Database and be active (`is_active = true`). The production must also exist. If crew doesn't exist or is inactive, you'll get a 400 error.  
> The `production_crew` link (step 3.6) is good practice but not enforced by the timesheet gateway — it's used for reporting and contract tracking.

**Expected — 201:**
```json
{
  "id": "ts-uuid",
  "crew_member_id": "...",
  "production_id": "...",
  "week_ending_date": "2026-07-05",
  "status": "draft",
  ...
}
```

**📌 Postman Tests:**
```javascript
const r = pm.response.json();
if (r.id) pm.environment.set("timesheetId", r.id);
```

---

### 5.2 — Create Timesheet for Scenic Painter

**POST** `{{baseUrl}}/api/timesheets`  
**Body:**
```json
{
  "crew_member_id": "{{crewId2}}",
  "production_id": "{{productionId}}",
  "week_ending_date": "2026-07-05"
}
```

---

### 5.3 — Save Daily Entries for Carpenter's Timesheet

**PUT** `{{baseUrl}}/api/timesheets/{{timesheetId}}/entries`  
**Body:**
```json
{
  "entries": [
    {
      "date": "2026-06-29",
      "day_of_week": "Monday",
      "full_day_worked": true,
      "overtime_hours": 0,
      "set_number": "SET-001",
      "site": "Longcross Studios",
      "travel": 25.00,
      "meal_breakfast": false,
      "meal_lunch": true,
      "meal_supper": false
    },
    {
      "date": "2026-06-30",
      "day_of_week": "Tuesday",
      "full_day_worked": true,
      "overtime_hours": 2,
      "set_number": "SET-001",
      "site": "Longcross Studios",
      "travel": 25.00,
      "meal_breakfast": false,
      "meal_lunch": true,
      "meal_supper": false
    },
    {
      "date": "2026-07-01",
      "day_of_week": "Wednesday",
      "full_day_worked": true,
      "overtime_hours": 0,
      "set_number": "SET-001",
      "site": "Longcross Studios",
      "travel": 25.00,
      "meal_breakfast": false,
      "meal_lunch": true,
      "meal_supper": false
    },
    {
      "date": "2026-07-02",
      "day_of_week": "Thursday",
      "full_day_worked": true,
      "overtime_hours": 1,
      "set_number": "SET-001",
      "site": "Longcross Studios",
      "travel": 25.00,
      "meal_breakfast": false,
      "meal_lunch": true,
      "meal_supper": false
    },
    {
      "date": "2026-07-03",
      "day_of_week": "Friday",
      "full_day_worked": true,
      "overtime_hours": 0,
      "set_number": "SET-001",
      "site": "Longcross Studios",
      "travel": 25.00,
      "meal_breakfast": false,
      "meal_lunch": true,
      "meal_supper": false
    }
  ]
}
```

**Expected — 200:** Updated timesheet with calculated totals  
> Note: Until BECTU rates are filled in, weekly_rate/gross_total will be £0

---

### 5.4 — Get Timesheet (view entries)

**GET** `{{baseUrl}}/api/timesheets/{{timesheetId}}`

---

### 5.5 — Get All Timesheets

**GET** `{{baseUrl}}/api/timesheets`  
**Optional:** `?production_id={{productionId}}&week_ending_date=2026-07-05`

---

### 5.6 — Bulk Distribute Timesheets → Emails Crew

**POST** `{{baseUrl}}/api/timesheets/bulk-distribute`  
**Body:**
```json
{
  "production_id": "{{productionId}}",
  "week_ending_date": "2026-07-05"
}
```

**Expected — 200:**
```json
{
  "message": "Timesheets distributed",
  "emails_sent": 2,
  "emails_skipped": 0,
  "timesheets_sent": 2
}
```

> ⚡ Each crew member with an email gets their weekly timesheet emailed.  
> Status changes to `sent`. `emails_skipped` = crew with no email address.

---

### 5.7 — Attach Invoice from Crew Member (Self-Employed)

> When a self-employed crew member sends back their invoice, attach it:

**POST** `{{baseUrl}}/api/timesheets/{{timesheetId}}/attach-invoice`  
**Body: form-data**

| Key | Value | Type |
|---|---|---|
| `file` | *(PDF invoice from crew)* | File |

**Expected — 200:**
```json
{
  "message": "Invoice attached",
  "timesheet": {
    "status": "invoice_received",
    "invoice_attachment_url": "http://localhost:5000/uploads/invoice_maya_xxx.pdf"
  }
}
```

---

### 5.8 — Chase Invoices (send reminder to crew who haven't submitted)

**POST** `{{baseUrl}}/api/timesheets/chase-invoices`  
**Body:**
```json
{
  "production_id": "{{productionId}}",
  "week_ending_date": "2026-07-05"
}
```

**Expected — 200:**
```json
{
  "message": "Chase emails sent",
  "emails_sent": 1,
  "emails_skipped": 0
}
```

> Only emails crew with status `sent` or `reviewed` (not yet `invoice_received`)

---

### 5.9 — Get Verification Pack

**GET** `{{baseUrl}}/api/timesheets/verification-pack/2026-07-05/{{productionId}}`

**Expected — 200:** Summary of all timesheets for that week/production with totals

---

### 5.10 — Verify Timesheet (Accountant signs off)

**POST** `{{baseUrl}}/api/timesheets/{{timesheetId}}/verify`  
**Body:** *(empty `{}`)*

**Expected — 200:**
```json
{
  "message": "Timesheet verified",
  "timesheet": { "status": "verified", ... }
}
```

> Do this for ALL timesheets in the week before creating a Pay Run.

---

### 5.11 — Monthly PAYE Report (Nov 2026)

**GET** `{{baseUrl}}/api/timesheets/paye-report?month=2026-11` (optional `&production_id={{productionId}}`) — all roles (guest read-only)

One row per PAYE crew member, covering **finalised** timesheets whose week ending falls in the month. A timesheet paid through a **processed** pay run uses that pay run's stored figures. Any other timesheet uses the pay-run rule: deducted = round(gross × PAYE rate, 2) and paid = gross − deducted. Self-employed crew are not listed.

**Expected — 200:**
```json
{
  "month": "2026-11",
  "production_id": null,
  "crew": [
    { "crew_member_id": "…", "crew_number": "C1", "name": "Tabitha Elliot", "timesheet_count": 2,
      "gross_pay": 1250.00, "amount_deducted": 250.00, "actually_paid": 1000.00 }
  ],
  "totals": { "gross_pay": 1250.00, "amount_deducted": 250.00, "actually_paid": 1000.00 }
}
```
**400** if `month` is missing or not `YYYY-MM`, or if `production_id` is not a UUID. The Timesheets page has a **PAYE Report** button (month and production pickers, Download CSV).

---

## ═══════════════════════════════════════════════
## PHASE 6: PAY RUNS (Module 3 — Part B)
### Accountant only
## ═══════════════════════════════════════════════

---

### 6.1 — Create Pay Run

**POST** `{{baseUrl}}/api/pay-runs`  
**Body:**
```json
{
  "production_id": "{{productionId}}",
  "week_ending_date": "2026-07-05"
}
```

**Expected — 201:**
```json
{
  "message": "Pay run created successfully",
  "pay_run": {
    "id": "pr-uuid",
    "production_id": "...",
    "week_ending_date": "2026-07-05",
    "status": "draft",
    "pay_run_items": [
      {
        "crew_member_id": "...",
        "employment_type": "paye",
        "gross_amount": "0.00",
        "withholding_amount": "0.00",
        "net_amount": "0.00",
        "sort_code": "20-14-56",
        "account_number": "12345678",
        "account_name": "T Hargreaves",
        "reference": "CSC-0001-2026-07-05"
      }
    ]
  },
  "summary": {
    "total_crew": 2,
    "total_gross": 0,
    "total_withheld": 0,
    "total_net": 0
  }
}
```

> ℹ️ Bank details are **encrypted at rest** in the database but always returned as **plaintext** in this response. The CSV export (step 6.4) also returns plaintext values.

**📌 Postman Tests:**
```javascript
const r = pm.response.json();
if (r.pay_run && r.pay_run.id) pm.environment.set("payRunId", r.pay_run.id);
```

---

### 6.2 — Process Pay Run (locks and calculates)

**POST** `{{baseUrl}}/api/pay-runs/{{payRunId}}/process`  
**Body:** *(empty `{}`)*

**Expected — 200:**
```json
{
  "message": "Pay run processed",
  "payRun": { "status": "processed", "processed_at": "...", ... },
  "items": [
    {
      "crew_member_id": "...",
      "employment_type": "paye",
      "gross_amount": 0.00,
      "withholding_amount": 0.00,
      "net_amount": 0.00,
      "sort_code": "20-14-57",
      "account_number": "12345679",
      "account_name": "T Hargreaves",
      "reference": "CSC-0001-W05JUL"
    },
    ...
  ]
}
```

> Note: Amounts will be £0 until BECTU rates are populated. Structure is correct.

---

### 6.3 — Get Pay Run Details

**GET** `{{baseUrl}}/api/pay-runs/{{payRunId}}`

---

### 6.4 — Export Pay Run as CSV

**GET** `{{baseUrl}}/api/pay-runs/{{payRunId}}/export-csv`

**Expected:** CSV download with columns:  
`Sort Code, Account Number, Account Name, Amount, Reference`

> In Postman: you'll see raw CSV text. Save it and import into your bank.

> **Row order** (also used by `GET /api/pay-runs/:id`, the pay run preview and both verification packs): Carpenters → Painters → Stagehands → Riggers → other trades → office roles; within a trade HOD → Supervisor → Chargehand → surname. Same layout as the combined timesheet, so the CSV can be checked line-by-line against the verification pack.

---

### 6.5 — Get All Pay Runs

**GET** `{{baseUrl}}/api/pay-runs`

---

## ═══════════════════════════════════════════════
## PHASE 7: COST REPORTS (Module 4)
### Accountant manages | MD has full access | Coordinator blocked
## ═══════════════════════════════════════════════

> Stay as Accountant: `{{accessToken}}` = `{{accountantToken}}`

---

### 7.1 — Add Invoice to Cost Report (On-a-Price production — Type 1)

**POST** `{{baseUrl}}/api/cost-reports/{{productionId}}/invoices`  
**Body:**
```json
{
  "invoice_description": "Wayne Manor Great Hall — Construction Invoice 1",
  "po_number": "CS-2026-0001",
  "date": "2026-07-10",
  "invoice_number": "INV-2026-001",
  "amount": 45000.00,
  "notes": "First instalment — timber frame and rough carpentry complete"
}
```

---

### 7.2 — Add Second Invoice

**POST** `{{baseUrl}}/api/cost-reports/{{productionId}}/invoices`  
**Body:**
```json
{
  "invoice_description": "Gotham Police Station — Construction Invoice 1",
  "po_number": "CS-2026-0002",
  "date": "2026-07-24",
  "invoice_number": "INV-2026-002",
  "amount": 28500.00,
  "notes": "Dressed set delivered on time"
}
```

---

### 7.3 — View Cost Report (Type 1)

**GET** `{{baseUrl}}/api/cost-reports/{{productionId}}`

> **Nov 2026:** On a Price productions show labour **before the pay run is processed**. This applies to this endpoint, `/type1`, the PDF and the labour CSV. Timesheets not yet booked by a processed pay run count at their timesheet total ex VAT, which is the same rule as the dashboard P&L. `metrics.total_labour_costs`, `labour_weekly`, total costs and profit include them. A booked timesheet counts once, through its entry; re-opening a pay run moves the timesheet back to the live figure. Cost Plus reports, the final cost report PDF and `/entries` still show booked labour only.

**Expected:**
```json
{
  "production": { "name": "...", "contract_type": "cost_plus", ... },
  "invoices": [ ... ],
  "totals": {
    "total_invoiced": 73500.00,
    "po_committed": 3528.00,
    "outstanding_pos": 0.00
  }
}
```

---

### 7.4 — Set Cost Plus Budget (for cost_plus productions — Type 2)

**POST** `{{baseUrl}}/api/cost-reports/{{productionId}}/budget`  
**Body:**
```json
{
  "total_budget": 850000.00,
  "margin_rate": 0.12,
  "contracted_weeks": 24,
  "budget_lines": [
    {
      "account_code": "LABOUR-01",
      "description": "Carpenters (HOD + 4 crew)",
      "weekly_cost": 8500.00,
      "weeks": 24,
      "total": 204000.00
    },
    {
      "account_code": "LABOUR-02",
      "description": "Scenic Painters (HOD + 2 crew)",
      "weekly_cost": 5200.00,
      "weeks": 20,
      "total": 104000.00
    },
    {
      "account_code": "MATERIALS-01",
      "description": "Timber & structural",
      "weekly_cost": 3000.00,
      "weeks": 24,
      "total": 72000.00
    }
  ]
}
```

**Expected — 200:**
```json
{
  "id": "budget-uuid",
  "production_id": "{{productionId}}",
  "margin_rate": "0.1200",
  "contracted_weeks": 24,
  "budget_lines": [
    {
      "id": "line-uuid",
      "budget_id": "budget-uuid",
      "account_code": "LABOUR-01",
      "description": "Carpenters (HOD + 4 crew)",
      "weekly_cost": "8500.00",
      "weeks": 24,
      "total": "204000.00",
      "sort_order": 0,
      "created_at": "2026-05-28T..."
    },
    ...
  ]
}
```

> ℹ️ **Budget lines are now stored in a normalised table** (`cost_plus_budget_lines`). Each line now has its own `id`, `budget_id`, and `sort_order`. The request body format is **unchanged** — send the same `budget_lines` array as before. The full list is **replaced** on every save (delete + re-insert).

---

### 7.5 — Get Cost Plus Report (Type 2)

**GET** `{{baseUrl}}/api/cost-reports/{{productionId}}/cost-plus`

**Expected:**
```json
{
  "production": { ... },
  "budget": {
    "id": "budget-uuid",
    "margin_rate": "0.1200",
    "contracted_weeks": 24,
    "budget_lines": [
      { "id": "line-uuid", "account_code": "LABOUR-01", "description": "...", "weekly_cost": "8500.00", "weeks": 24, "total": "204000.00", "sort_order": 0 }
    ]
  },
  "margin_rate": 0.12,
  "margin_percentage": "12%",
  "totals": {
    "total_labour_net": 0,
    "total_materials_net": 2940.00,
    "total_net": 2940.00,
    "total_margin": 352.80,
    "total_to_production": 3292.80
  },
  "materials_to_send": [ ... ],
  "labour_to_send": [ ... ]
}
```

---

## ═══════════════════════════════════════════════
## PHASE 8: FORECASTING (Module 5)
### Accountant + Coordinator both have access | Only MD can update ratios
## ═══════════════════════════════════════════════

---

### 8.1 — Get BECTU Rates

**GET** `{{baseUrl}}/api/forecasting/bectu-rates`

**Expected:** All trade/rank combinations (currently all £0 until rate card filled in)

---

### 8.2 — Get Percentometer Ratios

**GET** `{{baseUrl}}/api/forecasting/percentometer/ratios`

**Expected:**
```json
[
  { "cost_type": "Carpenters", "percentage": "0.4200" },
  { "cost_type": "Painters",   "percentage": "0.1800" },
  ...
]
```

---

### 8.3 — Percentometer Quick Estimate

> You know the Carpenter cost and want to estimate the TOTAL production cost

**POST** `{{baseUrl}}/api/forecasting/percentometer/calculate`  
**Body:**
```json
{
  "carpenter_cost": 204000.00
}
```

**Expected:**
```json
{
  "input_carpenter_cost": 204000,
  "estimated_total": 485714.29,
  "breakdown": {
    "Carpenters":  { "percentage": 42, "amount": 204000.00 },
    "Painters":    { "percentage": 18, "amount": 87428.57 },
    "Stagehands":  { "percentage": 9,  "amount": 43714.29 },
    "Riggers":     { "percentage": 6,  "amount": 29142.86 },
    "Timber":      { "percentage": 9,  "amount": 43714.29 },
    "Plasterwork": { "percentage": 6,  "amount": 29142.86 },
    "Misc":        { "percentage": 3,  "amount": 14571.43 },
    "Sculptors":   { "percentage": 2,  "amount": 9714.29  },
    "Metalwork":   { "percentage": 2,  "amount": 9714.29  },
    "Paint":       { "percentage": 2,  "amount": 9714.29  },
    "Glass":       { "percentage": 1,  "amount": 4857.14  }
  }
}
```

---

### 8.4 — Update Percentometer Ratios (MD only!)

> Switch to MD: `{{accessToken}}` = `{{mdToken}}`

**PUT** `{{baseUrl}}/api/forecasting/percentometer/ratios`  
**Body:**
```json
{
  "ratios": [
    { "cost_type": "Carpenters",  "percentage": 0.44 },
    { "cost_type": "Painters",    "percentage": 0.17 },
    { "cost_type": "Stagehands",  "percentage": 0.09 },
    { "cost_type": "Riggers",     "percentage": 0.06 },
    { "cost_type": "Timber",      "percentage": 0.09 },
    { "cost_type": "Plasterwork", "percentage": 0.05 },
    { "cost_type": "Misc",        "percentage": 0.03 },
    { "cost_type": "Sculptors",   "percentage": 0.02 },
    { "cost_type": "Metalwork",   "percentage": 0.02 },
    { "cost_type": "Paint",       "percentage": 0.02 },
    { "cost_type": "Glass",       "percentage": 0.01 }
  ]
}
```

---

### 8.5 — Get Supplier Catalogue

**GET** `{{baseUrl}}/api/forecasting/catalogue`

---

### 8.6 — Add Catalogue Item (Coordinator or MD)

> Switch to Coordinator: `{{accessToken}}` = `{{coordinatorToken}}`

**POST** `{{baseUrl}}/api/forecasting/catalogue`  
**Body:**
```json
{
  "supplier_name": "Jewson Building Supplies",
  "product_description": "Structural Timber 4x2 C24 (3m length)",
  "unit_of_measure": "length",
  "unit_price": 4.85,
  "notes": "Standard construction grade, available next day"
}
```

**📌 Postman Tests:**
```javascript
const r = pm.response.json();
if (r.id) pm.environment.set("catalogueItemId", r.id);
```

---

### 8.7 — Update Catalogue Item

**PUT** `{{baseUrl}}/api/forecasting/catalogue/{{catalogueItemId}}`  
**Body:**
```json
{
  "unit_price": 5.10,
  "notes": "Price updated June 2026"
}
```

---

### 8.8 — Create Forecast Scenario

> Switch to Accountant: `{{accessToken}}` = `{{accountantToken}}`

**POST** `{{baseUrl}}/api/forecasting/forecasts`  
**Body:**
```json
{
  "name": "Dark Knight S2 — Initial Forecast",
  "production_id": "{{productionId}}",
  "labour_items": [
    {
      "crew_type": "Carpenter HOD",
      "number_of_crew": 1,
      "number_of_weeks": 24,
      "overtime_hours": 5,
      "weekly_rate": 0,
      "overtime_rate": 0
    },
    {
      "crew_type": "Carpenter",
      "number_of_crew": 4,
      "number_of_weeks": 22,
      "overtime_hours": 3,
      "weekly_rate": 0,
      "overtime_rate": 0
    },
    {
      "crew_type": "Scenic Painter HOD",
      "number_of_crew": 1,
      "number_of_weeks": 20,
      "overtime_hours": 2,
      "weekly_rate": 0,
      "overtime_rate": 0
    }
  ],
  "materials_items": [
    {
      "supplier_name": "Jewson",
      "product_description": "Structural Timber 4x2",
      "quantity": 500,
      "unit_price": 5.10
    },
    {
      "supplier_name": "Flints Theatrical",
      "product_description": "Scene paint — assorted",
      "quantity": 100,
      "unit_price": 12.00
    }
  ]
}
```

**📌 Postman Tests:**
```javascript
const r = pm.response.json();
if (r.id) pm.environment.set("forecastId", r.id);
```

---

### 8.9 — Get All Forecasts

**GET** `{{baseUrl}}/api/forecasting/forecasts`

---

### 8.10 — Get Single Forecast

**GET** `{{baseUrl}}/api/forecasting/forecasts/{{forecastId}}`

---

### 8.11 — Update Forecast

**PUT** `{{baseUrl}}/api/forecasting/forecasts/{{forecastId}}`  
**Body:**
```json
{
  "name": "Dark Knight S2 — Revised Forecast (June 2026)"
}
```

---

## ═══════════════════════════════════════════════
## PHASE 9: WARREN'S DASHBOARD (Module 6)
### MD only
## ═══════════════════════════════════════════════

> Switch to MD: `{{accessToken}}` = `{{mdToken}}`

**Week selection (all week-based dashboard endpoints):** optional `?week_ending=YYYY-MM-DD`. Any date is snapped to the Sunday ending its Mon–Sun week. When omitted (or invalid), the dashboard uses the **latest week whose timesheets have been sent out** (status Distributed, Amendment Requested or Finalised), so it moves on automatically as soon as the next week is distributed; it falls back to the last completed Mon–Sun week only if no timesheet has been sent out. Weeks dated after the current week are ignored for the default, and weekly crew/labour figures count sent-out timesheets only (drafts are excluded). Applies to `/api/dashboard`, `/labour-costs`, `/crew-headcount`, `/po-spend`, `/accountant-overview`, `/coordinator-overview`.

- `GET /api/dashboard/labour-costs?week_ending=2026-11-01` → `{ current_week_ending, total_labour_this_week, breakdown: [{ production_id, production_name, amount, crew_count, status }] }`
- `GET /api/dashboard/crew-headcount?week_ending=2026-11-01` → `{ week_ending, total_active_crew, breakdown: [{ production_id, production_name, crew_count }] }` (crew = distinct crew with a timesheet that week)
- `GET /api/dashboard/po-spend?week_ending=2026-11-01` → adds `week_start`, `week_ending`; `total_approved_this_week` covers that Mon–Sun
- `production_pipeline` now lists active productions only (Pre-Production, Active Build, Strike); `pending_approvals.purchase_orders` counts Submitted + Invoice Received

---

### 9.1 — Full Dashboard

**GET** `{{baseUrl}}/api/dashboard`

**Expected:**
```json
{
  "summary": {
    "total_productions": 2,
    "active_productions": 1,
    "total_po_value": 3528.00,
    "total_crew": 2
  },
  "productions": [ ... ],
  "recent_pos": [ ... ],
  "timesheets_pending": 0,
  ...
}
```

---

### 9.2 — PO Spend Dashboard

**GET** `{{baseUrl}}/api/dashboard/po-spend`

**Expected:** PO spend grouped by production, status, and account code

---

### 9.3 — Productions Overview

**GET** `{{baseUrl}}/api/dashboard/productions`

**Expected:** All productions with their set count, crew count, PO total, invoice total

---

## ═══════════════════════════════════════════════
## PHASE 10: ROLE-BASED ACCESS CONTROL TESTS (403 checks)
### These should ALL return 403 — proving RBAC works
## ═══════════════════════════════════════════════

---

### 10.1 — Coordinator tries to access Dashboard → 403

**GET** `{{baseUrl}}/api/dashboard`  
**Auth:** Bearer `{{coordinatorToken}}`

**Expected — 403:**
```json
{ "error": "Access denied for role construction_coordinator on GET /api/dashboard" }
```

---

### 10.2 — Coordinator tries to create a Pay Run → 403

**POST** `{{baseUrl}}/api/pay-runs`  
**Auth:** Bearer `{{coordinatorToken}}`  
**Body:** `{}`

**Expected — 403**

---

### 10.3 — Coordinator tries to view Cost Reports → 403

**GET** `{{baseUrl}}/api/cost-reports/{{productionId}}`  
**Auth:** Bearer `{{coordinatorToken}}`

**Expected — 403**

---

### 10.4 — Coordinator tries to approve a PO → 403

**POST** `{{baseUrl}}/api/purchase-orders/{{poId}}/approve`  
**Auth:** Bearer `{{coordinatorToken}}`

**Expected — 403**

---

### 10.5 — Accountant tries to create a Production → 403

**POST** `{{baseUrl}}/api/productions`  
**Auth:** Bearer `{{accountantToken}}`  
**Body:** `{}`

**Expected — 403**

---

### 10.6 — Accountant tries to update Percentometer Ratios → 403

**PUT** `{{baseUrl}}/api/forecasting/percentometer/ratios`  
**Auth:** Bearer `{{accountantToken}}`  
**Body:** `{ "ratios": [] }`

**Expected — 403**

---

### 10.7 — Accountant tries to create PO → 403

**POST** `{{baseUrl}}/api/purchase-orders`  
**Auth:** Bearer `{{accountantToken}}`  
**Body:** `{}`

**Expected — 403**

---

### 10.8 — Unauthenticated request → 401

**GET** `{{baseUrl}}/api/productions`  
**Auth:** *(remove the Authorization header entirely)*

**Expected — 401:**
```json
{ "error": "Missing or invalid authorization header" }
```

---

### 10.9 — Expired/Invalid Token → 401

**GET** `{{baseUrl}}/api/productions`  
**Auth:** `Bearer this.is.not.a.valid.token`

**Expected — 401:**
```json
{ "error": "Invalid or expired token" }
```

---

## ═══════════════════════════════════════════════
## PHASE 11: LOGOUT
## ═══════════════════════════════════════════════

### 11.1 — Logout (invalidates refresh token)

**POST** `{{baseUrl}}/api/auth/logout`  
**Auth:** Bearer `{{accessToken}}`  
**Body:**
```json
{
  "refresh_token": "{{refreshToken}}"
}
```

**Expected — 200:**
```json
{ "message": "Logged out successfully" }
```

---

### 11.2 — Verify Refresh Token is Invalid After Logout

**POST** `{{baseUrl}}/api/auth/refresh`  
**Body:**
```json
{ "refresh_token": "{{refreshToken}}" }
```

**Expected — 401:** `{ "error": "Invalid or expired refresh token" }`

---

## ═══════════════════════════════════════════════
## FULL ROLE PERMISSIONS SUMMARY
## ═══════════════════════════════════════════════

| Module | Managing Director | Construction Accountant | Construction Coordinator |
|--------|:-----------------:|:-----------------------:|:------------------------:|
| Auth (login/logout/me) | ✅ | ✅ | ✅ |
| **M7 Productions** — Create/Edit | ✅ | ❌ | ✅ |
| **M7 Productions** — Read | ✅ | ✅ (read-only) | ✅ |
| **M7 Sets** — Create/Edit/Delete | ✅ | ❌ | ✅ |
| **M7 Documents** — Upload | ✅ | ❌ | ✅ |
| **M1 POs** — Create/Edit/Delete/Submit | ✅ | ❌ | ✅ |
| **M1 POs** — Approve | ✅ | ❌ | ❌ |
| **M1 POs** — Read + Attach Invoice | ✅ | ✅ | ✅ |
| **M2 Crew** — Create/Edit/Link | ✅ | ✅ | ✅ |
| **M2 Crew** — Documents | ✅ | ✅ | ✅ |
| **M3 Timesheets** — Full manage | ✅ | ✅ | ❌ (read-only) |
| **M3 Pay Runs** — Full manage | ✅ | ✅ | ❌ |
| **M4 Cost Reports** — Full manage | ✅ | ✅ | ❌ |
| **M5 Forecasts** — Create/Edit/Delete | ✅ | ✅ | ❌ |
| **M5 Supplier Catalogue** — Full manage | ✅ | ❌ | ✅ |
| **M5 Percentometer** — Read/Calculate | ✅ | ✅ | ✅ |
| **M5 Percentometer Ratios** — Update | ✅ | ❌ | ❌ |
| **M5 BECTU Rates** — Read | ✅ | ✅ | ✅ |
| **M6 Dashboard** — Full access | ✅ | ❌ | ❌ |

---

## MATERIALS STOCK — ITEM PHOTO

One photo per stock item (shown in the Photo column of Materials → Current Held Stock).

- **POST** `{{baseUrl}}/api/materials-inventory/<id>/photo` — form-data `photo` (JPEG/PNG, max 25 MB) → **200** stock row with `has_photo: true` (replaces any existing photo)
- **GET** `{{baseUrl}}/api/materials-inventory/<id>/photo` → image stream · **404** if no photo
- **DELETE** `{{baseUrl}}/api/materials-inventory/<id>/photo` → **200** stock row with `has_photo: false`

`GET /api/materials-inventory` rows now include `has_photo` (boolean).

---

## ADDENDUM 6 — QUOTES

All three staff roles have full access; Guest can only `GET`. Header and lines can only change while the quote is **Draft** (otherwise **409**). Totals (`subtotal`, `discount_amount`, `vat_amount`, `total`) are always recalculated by the server.

- **GET** `{{baseUrl}}/api/quotes?status=draft,sent&production_id=<uuid>&recipient_type=internal&date_from=2026-11-01&date_to=2026-11-30&search=CSL-Q-00` → **200** list (all filters optional; `search` matches reference or title)
- **GET** `{{baseUrl}}/api/quotes/<id>` → **200** quote with `lines[]` in display order, `sends[]` (send history, newest first), `revision`, `share_token` · **404**
- **POST** `{{baseUrl}}/api/quotes` → **201** quote with a new `reference` (`CSL-Q-0001` …)
  ```json
  { "title": "Scenic Construction — Les Mis UK Tour", "recipient_type": "internal",
    "production_id": "<uuid>", "department": "Scenic", "introduction": "Scope summary" }
  ```
  External: `"recipient_type": "external", "recipient_name", "recipient_company", "recipient_email"` (all required), `production_id` optional.
  Optional: `quote_date` (default today), `valid_until` (default +30 days), `footer_notes`, `vat_treatment` (`standard` | `zero` | `exempt`), `discount_type` (`percent` | `fixed`) + `discount_value`.
- **PATCH** `{{baseUrl}}/api/quotes/<id>` → **200** any header field(s) · **409** if not Draft
- **DELETE** `{{baseUrl}}/api/quotes/<id>` → **204** · **409** if not Draft, or if it has been sent before (a revision)
- **POST** `{{baseUrl}}/api/quotes/<id>/lines` → **201** full quote
  ```json
  { "line_type": "labour_grade", "description": "Carpenter", "bectu_rate_id": "<uuid>",
    "quantity": 5, "unit": "day", "unit_rate": 312.50, "note": "optional" }
  ```
  `line_type`: `labour_grade` | `labour_department` | `materials` | `plant_hire` | `misc` (misc: `quantity` defaults to 1, `unit_rate` = lump sum)
- **PATCH** `{{baseUrl}}/api/quotes/<id>/lines/<lineId>` → **200** full quote
- **DELETE** `{{baseUrl}}/api/quotes/<id>/lines/<lineId>` → **200** full quote
- **PUT** `{{baseUrl}}/api/quotes/<id>/lines/reorder` `{ "line_ids": ["<uuid>", "<uuid>"] }` → **200** (must list every line once)
- **POST** `{{baseUrl}}/api/quotes/<id>/send` → **200** full quote. Draft → Sent; on a Sent quote it is a re-send. Needs ≥ 1 line. Stores a snapshot of what went out in the send history.
  - `{ "method": "email", "to": "pm@production.co.uk" }` — emails the PDF (`to` defaults to the external recipient's email) · **502** if the email fails (nothing is recorded)
  - `{ "method": "download" }` — records the send; then download with `GET /pdf`
  - `{ "method": "link" }` — sets `share_token`; the recipient opens `{{baseUrl}}/api/public/quotes/<share_token>`
  - **409** if the quote is Approved / Declined / Awaiting PO Ref / Invoice Raised
- **POST** `{{baseUrl}}/api/quotes/<id>/revise` → **200** Sent quote back to Draft as `revision + 1` (history kept) · **409** unless Sent
- **GET** `{{baseUrl}}/api/quotes/<id>/pdf` → **200** PDF of the current quote · `?send_id=<uuid>` → the PDF exactly as that send went out · **404**
- **GET** `{{baseUrl}}/api/public/quotes/<share_token>` → **200** PDF (inline, no login) of the latest sent version · **404** unknown token
- **POST** `{{baseUrl}}/api/quotes/<id>/status` `{ "status": "approved", "note": "optional" }` → **200** · **409** for a move not allowed
  Allowed: `sent → approved | declined` · `approved → awaiting_po_ref` · `awaiting_po_ref → invoice_raised` (needs `po_reference`, e.g. `{ "status": "invoice_raised", "po_reference": "PO-7781" }`). `sent` is reached only through `/send` (**400** here).

## ADDENDUM 6 — SALES

Reads the local copy of Xero sales invoices (`xero_invoices`). Only Xero `AUTHORISED` and `PAID` invoices are shown. `sales_status` is derived: `paid` (nothing due) · `overdue` (amount due, past due date) · `outstanding` (amount due, not yet due). Guest can `GET`; only the three staff roles can allocate.

- **GET** `{{baseUrl}}/api/sales/invoices?status=overdue,outstanding&production_id=unallocated&date_from=2026-10-01&date_to=2026-10-31&search=0041` → **200** (`production_id` = a uuid or `unallocated`; date range is on invoice date; `search` matches invoice number, customer (Xero contact) or Xero reference — CS-07). Each row includes `contact_name` (Customer column) and `allocation_source` (`auto` | `manual` | null)
- **GET** `{{baseUrl}}/api/sales/invoices/export?<same filters>` → **200** CSV download `sales-invoices-YYYY-MM-DD.csv`
- **GET** `{{baseUrl}}/api/sales/invoices/<id>` → **200** invoice + `suggested_production` (set when exactly one production code appears in the Xero reference **as a whole word** — `CS1` no longer matches `CS10`) + `suggestion_count`
- **PATCH** `{{baseUrl}}/api/sales/invoices/<id>/allocation` `{ "production_id": "<uuid>" }` → **200** · `{ "production_id": null }` unallocates · **400** unknown production. Any manual allocate/unallocate sets `allocation_source: "manual"`, and auto-link never touches that invoice again
- **GET** `{{baseUrl}}/api/sales/summary` → **200** `{ productions: [...], totals: {...} }` — one row per production with allocated invoices: `total_invoiced`, `received`, `outstanding`, `overdue` (unallocated invoices are in the Unallocated filter)
- **GET** `{{baseUrl}}/api/sales/invoices/<id>/notes` → **200** `{ available, notes: [{ text, user, date }] }` — comments left on the invoice in Xero, read live; `available: false` when Xero can't be asked right now
- **GET** `{{baseUrl}}/api/sales/unallocated-reminder` → **200** `{ "count": 3, "days": 7 }` (invoices unallocated for over 7 days since first synced)
- **POST** `{{baseUrl}}/api/sales/auto-allocate` → **200** `{ "allocated": 4 }` (CS-06) — links every never-touched, unallocated Authorised/Paid invoice whose reference contains exactly one production code (3+ characters) as a whole word; audited as `sales_invoice_auto_allocated`. Also runs automatically after every Xero sync. Staff roles only.

---

## ADDENDUM 6 — XERO CONNECTION & SYNC

**Setup (once).** In the Xero developer portal create a *Web app* and add the redirect URI. Then set on the backend:

| Variable | Example | Notes |
| --- | --- | --- |
| `XERO_CLIENT_ID` | `ABC123…` | From the Xero app |
| `XERO_CLIENT_SECRET` | `…` | From the Xero app — keep secret |
| `XERO_REDIRECT_URI` | `https://<frontend-domain>/api/public/xero/callback` | Must match the Xero app exactly |
| `XERO_SCOPES` | *(optional)* | Default `offline_access accounting.invoices.read`. Apps created before 2 March 2026 may use `offline_access accounting.transactions.read` |
| `FRONTEND_URL` | `https://<frontend-domain>` | Optional — the browser returns to `<FRONTEND_URL>/sales` after connecting (defaults to the redirect URI's origin) |

Tokens are stored AES-256-GCM encrypted (`ENCRYPTION_KEY`). The state parameter is signed with `JWT_SECRET`.

- **GET** `{{baseUrl}}/api/xero/status` → **200** `{ configured, status: connected | needs_reconnect | disconnected | not_connected, tenant_name, connected_at, connected_by_name, last_synced_at, last_sync_attempt_at, last_sync_status, last_sync_error, last_sync_count }` — all roles; never returns tokens
- **GET** `{{baseUrl}}/api/xero/connect` → **200** `{ url }` (Managing Director only) — open `url` in the browser to reach Xero's consent screen
- **GET** `/api/public/xero/callback?code=…&state=…` — Xero redirects the browser here (no token needed); redirects on to `/sales?xero=connected` (or `cancelled` / `error&message=…`) and starts the first full sync in the background
- **POST** `{{baseUrl}}/api/xero/sync` `{ "mode": "manual" }` → **200** `{ ran: true, count, auto_allocated, status }` · `{ ran: false, reason: "already_running" }` · **409** not connected / connection expired · **502** Xero error (cached data kept). `"mode": "auto"` is what the Sales page sends on open: it does nothing if Xero is not connected or a sync ran in the last 5 minutes. Staff roles only.
- **DELETE** `{{baseUrl}}/api/xero/connection` → **200** status (Managing Director only) — revokes the token at Xero, stops syncing; synced invoices and allocations stay

**Sync rules.** Only sales invoices (`Type == "ACCREC"`) are pulled, 1,000 per page. After the first full sync, only invoices changed since the last successful sync are requested (`If-Modified-Since`). One sync runs at a time. A nightly sync runs at 02:30 UK time so the Xero refresh token never lapses (it expires after 60 days unused). If Xero rejects the refresh token the status becomes `needs_reconnect` and the Managing Director reconnects from the Xero line on the Sales page.

---

## DASHBOARD & PRODUCTION REPORTING (Nov 2026 — CS-01 … CS-08)

All money here is **live and ex VAT**: draft timesheets count as soon as they are saved; POs count once Issued (Issued, Invoice Received, Pending Approval, Approved — not Draft, Submitted or Voided); plant & hire is included in materials. The Cost Report shows booked supplier figures (approved POs); its labour is live for On a Price productions (Nov 2026) and booked only (processed pay runs) for Cost Plus and, since the 24-Nov feedback round, is ex VAT too — see below. Management costs = labour days and POs on a universal *management* set code; they are reported separately and kept out of Profit / Loss.

**Dashboard (CS-01)**
- **GET** `{{baseUrl}}/api/dashboard/production-pl` → **200** `{ generated_at, vat_basis: "ex_vat", productions: [{ production_id, production_name, contract_type, budget_revenue, invoiced_to_date, labour_charged, labour_booked, labour_unbooked, draft_timesheets, materials_charged, materials_po, materials_po_approved, materials_hire, management_costs, profit_loss, profit_pct }], totals }` — active productions only. `budget_revenue` = agreed price (On a Price) or Σ budget lines (Cost Plus); `null` when no budget (then `profit_loss` is `null`). `/api/dashboard/cost-summary` is unchanged.

**Production history (CS-05)** — guest can read
- **GET** `{{baseUrl}}/api/productions/<id>/history` → **200** `{ production, summary (same shape as a production-pl row), weeks: [{ week_ending_date, labour_total, labour_management, crew_count, timesheet_count, draft_count, po_total, po_management, po_count, total }] }` — newest week first; POs are bucketed into the Mon–Sun week of `date_of_po`
- **GET** `{{baseUrl}}/api/productions/<id>/history/weeks/2026-11-22` → **200** `{ timesheets: [{ timesheet_id, name, trade, rank, status, paid, days_worked, overtime_hours, sets, net }], purchase_orders: [{ …, counts_in_costs }], totals }` · **400** not a date
- **GET** `{{baseUrl}}/api/productions/<id>/set-costs` → **200** `{ rows: [{ set_code, set_name, source: production | unknown | management | unassigned, labour, materials, total }], totals }` — labour is split by days worked on each set; days with no set → Unassigned

**Set codes (CS-03 / CS-04)**
- **GET** `{{baseUrl}}/api/set-codes?production_id=<id>` → **200** `[{ code, name, source: production | universal, category }]` — dropdown source (production sets first; a production set wins over a universal code with the same text)
- **GET** `{{baseUrl}}/api/universal-set-codes?include_inactive=true` → **200** list
- **POST** `{{baseUrl}}/api/universal-set-codes` `{ "code": "MGT-BEN", "name": "Ben — management" }` → **201** · **409** code exists (case/space-insensitive) · **400** missing fields
- **PATCH** `{{baseUrl}}/api/universal-set-codes/<id>` `{ "is_active": false }` → **200** (codes are deactivated, never deleted)
- **POST** `{{baseUrl}}/api/universal-set-codes/import` form-data `csv` (columns `code,name`) → **200** `{ created, updated, errors }`
- **GET** `{{baseUrl}}/api/productions/sets/import/template` → CSV `set_number,set_name,shoot_week,handover_date,completion_status,notes`
- **POST** `{{baseUrl}}/api/productions/<id>/sets/import/preview` form-data `csv` → **200** `{ rows: [{ row, valid, errors, action: create | update, … }], summary: { total_rows, create, update, invalid } }` (nothing written)
- **POST** `{{baseUrl}}/api/productions/<id>/sets/import` form-data `csv` → **200** `{ created, updated, errors }` — matching set numbers are updated, new ones added, nothing deleted; dates `YYYY-MM-DD` or `DD/MM/YYYY`
- **POST/PUT** `/api/productions/<id>/sets…` → **409** when the set number already exists on the production (trimmed, case-insensitive). **DELETE** a set → **400** while POs **or timesheet days** use it
- **PUT** `/api/timesheets/<id>/entries` and **POST/PUT** `/api/purchase-orders…` → unchanged, plus an optional `warnings: [{ set_code, message }]` when a set code isn't in the production's list (the value is still saved)

**Commercial rate (CS-08)**
- **PATCH** `{{baseUrl}}/api/settings/commercial_rate_uplift_pct` `{ "value": 10 }` → **200** (number 0–100; audited) · **400** otherwise
- **PUT** `{{baseUrl}}/api/productions/<id>` `{ "rate_card_type": "commercial" }` → **200** (`standard` | `commercial`; audited) · **400** other values. `POST /api/productions` accepts `rate_card_type` too (default `standard`)
- **POST** `{{baseUrl}}/api/productions/<id>/recalculate-timesheets` → **200** `{ recalculated, changed, skipped: [{ timesheet_id, name, week_ending_date, reason }] }` — re-prices unfinalised timesheets with the current rate card. Finalised timesheets are never touched; **no emails are sent**; a timesheet whose stored total can't be reproduced from its daily entries (e.g. CSV-imported allowances) is skipped and listed. **400** archived production
- On a commercial production every rate-card day and OT rate is × (1 + uplift%), rounded to the penny per rate; Sunday = uplifted day × 2; meals, mileage, travel, per diem and ad hoc are not uplifted; a manual rate override is used as entered. Timesheets store the multiplier used (`rate_multiplier`); `GET /api/timesheets/<id>` also returns `effective_rate_multiplier`

---

## FEEDBACK ROUND — 24 Nov 2026 (FB-01 … FB-08)

**Cost report — invoices + ex VAT (FB-01)**
- **GET** `{{baseUrl}}/api/cost-reports/<id>` (and `/type1`, `/type2`, `?as_at_date=YYYY-MM-DD`) → `metrics` are **ex VAT** (`vat_basis: "ex_vat"`): supplier = PO net, labour = timesheet total before VAT, + hire. New: `metrics.budget`, `budget_remaining` (On a Price), `invoiced_xero`, `invoiced_manual`; `profit_percentage_of_turnover` is `null` when nothing is invoiced.
- `invoices_to_production` / `invoiced_to_production` = allocated Xero invoices (authorised/paid; `source: "xero"`, `amount` = Xero sub-total ex VAT, plus `vat`, `gross`, `xero_status`) **plus** manual rows (`source: "manual"`). A manual row with the same invoice number as a counted Xero invoice has `duplicate_of_xero: true, counted: false` and is not in the total. As-at filters invoices by date too.
- `labour_weekly[].total` is ex VAT (`total_vat`, `total_inc_vat` alongside; crew rows carry `net_total`, `vat`, `grand_total`).
- **POST** `/api/cost-reports/<id>/invoices` unchanged — enter the amount **ex VAT**.

**Production budget (FB-02)**
- **PUT** `{{baseUrl}}/api/productions/<id>` `{ "agreed_price": 75000 }` → **200** (also `"75,000.50"`, `"£75,000"`; `null` or `""` clears; audited as `production_budget_changed`) · **400** negative, > 2 dp or not a number. `POST /api/productions` accepts `agreed_price` too.
- **GET** `/api/dashboard/production-pl` → `totals.budgeted_count`; `totals.budget_revenue` / `totals.profit_loss` are `null` when no production has a budget (FB-03).

**Timesheets — bulk verify + verify without invoice (FB-05 / FB-06)**
- **POST** `{{baseUrl}}/api/timesheets/bulk-verify` `{ "timesheet_ids": ["<uuid>", …] }` (1–200) → **200** `{ message, verified_count, skipped_count, verified: [ids], skipped: [{ timesheet_id, code: NOT_FOUND | NOT_READY | INVOICE_REQUIRED, reason }] }` · **400** empty / > 200 / not ids. Same rules as single verify; never overrides a missing invoice.
- **POST** `{{baseUrl}}/api/timesheets/<id>/verify` `{ "invoice_override_reason": "Invoice promised by email" }` → **200** `{ message: "Timesheet verified without invoice", timesheet }` for a self-employed timesheet with no invoice (reason ≥ 5 chars; stored as `invoice_override_reason/_by/_at`; audited as `timesheet_finalised_without_invoice`). Without a reason → **409** `{ error: "INVOICE_REQUIRED" }` (unchanged). Already verified → **409**.

**Percentometer (FB-07)** — matches `Percentometer FINAL.xlsx`
- **GET** `{{baseUrl}}/api/forecasting/percentometer/settings` → `{ atl_pct, default_atl_pct: 25 }`
- **PATCH** `{{baseUrl}}/api/settings/percentometer_atl_pct` `{ "value": 25 }` → **200** (0 ≤ x < 100; audited) · **400** otherwise
- **POST** `{{baseUrl}}/api/forecasting/percentometer/calculate` `{ "crew": [{ "grade": "Supervisor", "weekly_rate": 2365, "headcount": 1, "weeks": 6 }, { "grade": "Chargehand", "weekly_rate": 1955, "headcount": 3, "weeks": 4 }, { "grade": "Carpenter", "weekly_rate": 1655, "headcount": 10, "weeks": 8 }], "atl_pct": 25 }` → **200** `{ known_cost: 170050, atl_pct: 25, total_estimated_job_cost: 539841.27, breakdown: [{ cost_type, base_percentage, percentage, estimated_value, is_atl }], crew }` — or send `known_cost` instead of `crew`; `atl_pct` defaults to the saved setting. `/api/percentometer/calculate` uses the same maths.
- **POST** `/api/forecasting/forecasts` accepts `percentometer_atl_pct`; `percentometer_total` now uses the same calculation (no longer a fixed ÷ 0.42).

**Cost Forecasts (FB-08)**
- **PUT** `{{baseUrl}}/api/forecasting/cost-forecasts/<id>` now also takes `rate_card_type` (`standard` | `commercial`), `travel_hourly_rate`, `per_diem_rate`, `margin_enabled`, `margin_pct`, and per crew line `ot_hours`, `ot_rate`, `travel_hours`, `per_diem_days`, `saturday_days`, `saturday_rate`, `sunday_days`, `sunday_rate`, `margin_applied` (blank rates = defaults: Saturday = day rate, Sunday = 2 × day rate, OT = rate card); non-labour lines take `margin_applied`. The server re-prices everything and returns the header **with** `crew_lines` and `non_labour_lines`. **400** for negative / non-numeric values.
- `total_crew_cost`, `total_non_labour_cost`, `grand_total_cost` stay cost **without** margin; new `margin_total`, `grand_total_with_margin`, `rate_multiplier`. Lock freezes the multiplier; version copies every new field. New forecasts start on the production's rate card; existing ones stay standard.

---

## RATE CARD — editable commercial rates with version history (Nov 2026, RC-01 … RC-07)

See `RATE_CARD_VERSIONING_PLAN.md`. Every rate row is now a **version** (`effective_from` → `effective_to`; current = `effective_to: null`). Rate objects also carry `commercial_daily_rate`, `commercial_overtime_rate`, `commercial_weekly_rate` (`null` = **Auto** = standard × commercial uplift %; a value = **Set**, used as entered on commercial productions), `created_by`, `change_note`.

- **PATCH** `{{baseUrl}}/api/crew-rates/<id>` (MD · Accountant · Coordinator; **guest → 403**)
  Body: any of `daily_rate`, `overtime_rate`, `weekly_rate`, `commercial_daily_rate`, `commercial_overtime_rate`, `commercial_weekly_rate` (0 – 100,000, max 2 dp; `null`/`""` clears — commercial back to Auto) and optional `change_note` (≤ 500).
  → **200** the **current version**. A change closes the current version yesterday (UK) and creates a new one from today (**new `id`**; audit `rate_version_created`). A second change on the same day corrects today's version (same `id`; audit `rate_corrected`). Same values → **200**, nothing written.
  → **400** invalid value / nothing to change · **404** unknown id · **409** `{ error, current_id }` when the id is an old version (or a simultaneous change won).
- **GET** `{{baseUrl}}/api/crew-rates/<id>/versions` (all roles) → every version of that grade, newest first, with `created_by_name`.
- **GET** `/api/crew-rates?current=true` → one row per grade (the current version). `/api/crew-rates/history` → superseded versions grouped by rate year.
- **POST** `/api/crew-rates/preview` → also `blocked: [{ trade, rank, current_from }]` (effective date not after the current version) and `commercial_overrides_not_carried: [{ trade, rank, … }]`.
- **POST** `/api/crew-rates/import` → **400** with `blocked` when the date is not after the current version (re-importing the same `rate_year` + `effective_from` updates that version). New-year versions start with commercial rates on Auto; the response lists `commercial_overrides_not_carried`.
- **Sunday rate:** rate objects also carry `sunday_rate` (null = Auto: 2 × day rate) and `commercial_sunday_rate` (null = Auto: Set Sunday rate + uplift %, else 2 × the commercial day rate). Both can be sent to the PATCH above and are versioned the same way. Timesheet reads include `sunday_rate` (null = 2 × `daily_rate`) and `applied_sunday_rate`; a manual Rate Override still pays Sunday at 2 × the override.
- Timesheets now carry `applied_daily_rate` / `applied_overtime_rate` (the rates they were priced with). Finalised timesheets show these, so later rate changes never alter an old record; drafts re-price on save with the version in force for their week ending.

---

## BARCODES, LADDER INSPECTIONS & HOD ATTENDANCE (Dec 2026 — M6 / M3)

Run `npm run migration:run` first (`1796639719113-AssetBarcodeTrackingAndLadderInspections`, `1796639719114-HodRoleAndCrewAttendance`). Every save below that takes a `request_id` (UUID, generated by the client) is safe to retry: the same id is never applied twice.

**Barcode scanner**
- **GET** `{{baseUrl}}/api/scan/<code>` (all roles incl. guest; case and spaces ignored) → **200** `{ type: "asset", asset: { id, name, barcode, location, condition, last_service_date, has_image, … } }` (no cost fields) or `{ type: "ladder", ladder: { …, status, reminder, last_inspection } }` · **404** `Barcode not recognised` · **409** the code is on more than one record · **400** blank.
- One label namespace: assets and ladders can't share a barcode. Create/update of either → **409** `Barcode X is already used by …`.

**Assets / Plant — tracking fields, moves, image, documents**
- **POST/PUT** `/api/assets-plant[/<id>]` accept `barcode`, `location`, `last_service_date` (YYYY-MM-DD). PUT still replaces every field (send the full asset). Changing `location` here logs a movement with `source: "cms"`. `condition`: Good · Fair · Needs repair · Out of service (old values are kept until edited).
- **GET** `/api/assets-plant/locations` → `{ locations: [..] }` (distinct, for the picker).
- **POST** `/api/assets-plant/<id>/move` (staff) `{ "to_location": "Bay 3", "expected_location": "Rack A", "request_id": "<uuid>" }` → **200** `{ message, movement, replayed }` · **409** `{ code: "MOVED", current_location }` when someone moved it first (resend with the new `expected_location` and a **new** `request_id`) · **400** already there / blank.
- **GET** `/api/assets-plant/<id>/movements` → `{ movements: [{ from_location, to_location, source: scanner|cms, moved_by_name, moved_at }] }`.
- **GET / POST (form-data `image`, JPEG or PNG) / DELETE** `/api/assets-plant/<id>/image`. Lists return `has_image`, never the storage key.
- **GET / POST (form-data `file`)** `/api/assets-plant/<id>/documents`, **GET** `…/documents/<docId>/view`, **DELETE** `…/documents/<docId>` — same as the other attached-document endpoints.

**Ladders — inspections and clearance**
- **POST** `/api/ladders/<id>/inspections` (staff) `{ "result": "pass" | "fail", "notes": "…", "next_inspection_due": "YYYY-MM-DD", "request_id": "<uuid>" }` → **201** `{ event, ladder, replayed: false }`. `fail` needs `notes` and sets `status: "out_of_service"` in the same save. A later pass does **not** clear it.
- **POST** `/api/ladders/<id>/clear` (**MD and Coordinator only**; accountant → 403) `{ "reason": "Foot replaced", "request_id": "<uuid>" }` → **201** · **409** `PASS_REQUIRED` unless the latest inspection is a pass · **400** already in service / no reason.
- **GET** `/api/ladders/<id>/events` → full history (inspections + clearances, never edited or deleted). Ladder objects carry `status` (`in_service` | `out_of_service`).

**HOD role + attendance**
- Users: role `hod` needs `crew_member_id` (crew record with a department) and `hod_production_id` on **POST /api/users** and **PATCH /api/users/<id>** → **400** otherwise. Changing away from `hod` clears both. `GET /api/users` adds `hod_crew_name`, `hod_department`, `hod_production_name`.
- Editing a login (MD only): **PATCH** `/api/users/<id>` also takes `email` (trimmed, lower-cased; **409** `Email already registered` if another login has it, **400** if invalid) and `full_name` (**400** if blank). For an HOD, send any of `email`, `full_name`, `crew_member_id`, `hod_production_id`; the password is unchanged. Settings → Users → **Edit** on an HOD row.
- A HOD login can only call `/api/auth/*`, `GET /api/attendance` and `PUT /api/attendance/…` (everything else → 403). Their production and department come from their login; any `production_id` they send is ignored. Not linked → **403** `HOD_NOT_CONFIGURED`.
- **GET** `{{baseUrl}}/api/attendance?production_id=<id>&week_ending=YYYY-MM-DD&department=Carpenters` (staff + guest; HOD without params) → `{ production, department, is_hod, week_ending, week_commencing, today, days[7], crew: [{ id, crew_number, first_name, last_name, department, badge: HOD|SUP|CH|LAB|null, locked, days: [{ date, is_in, ot_hours }] }], last_updated }`. Crew = assigned to the production that week, on a timesheet there this/last week, or already marked. `week_ending` must be a Sunday (default: this week).
- **PUT** `{{baseUrl}}/api/attendance/<crewMemberId>/<YYYY-MM-DD>` (staff + HOD) `{ "is_in": true, "ot_hours": 2, "production_id": "<id>" }` (HOD: omit `production_id`) → **200** `{ record }`. Absolute values, so repeats are harmless. **400** OT not whole hours 0–24 / OT without IN / future day · **403** HOD outside their department · **409** `LOCKED` once that crew's timesheet for the week is verified.
- **GET** `/api/attendance/summary?production_id=<id>&date=YYYY-MM-DD` (staff + guest) → `{ total_in_today, total_crew, total_ot_today, departments: [{ department, crew_total, in_today, ot_today, ot_week_to_date, days_week_to_date }], last_updated }`.
- **GET** `/api/attendance/export?production_id=<id>&week_ending=YYYY-MM-DD&format=timesheet|payroll` (staff) → CSV. `timesheet` = Timesheets → Import columns (only crew with at least one day IN; the import preview still refuses verified weeks). `payroll` = Addendum 7 columns (`employee_id, full_name, department, mon_in, mon_ot … sun_ot, week_commencing`).

---

## MD DASHBOARD V2 — Weekly Workforce Comparison (Dec 2026, Warren's add-on)

- **GET** `{{baseUrl}}/api/dashboard/workforce-comparison?week_ending=YYYY-MM-DD[&production_id=<uuid>]` (**Managing Director only**; accountant / coordinator / guest / HOD → **403**)
  → **200** `{ weeks: [{ week_ending, total, departments: [{ department, count }] }] }` — 12 weeks, newest first, each week zero-filled. Counts distinct crew on sent-out timesheets (distributed, amendment requested, verified), so someone on two productions counts once; `total` equals `/api/dashboard/crew-headcount` for that week. Grouped by the crew member's **current** trade (blank → `Unclassified`). `Cache-Control: no-store`.
  → **400** `week_ending` not a Sunday / bad `production_id`.
- The dashboard's Management Financial Overview and Action Centre use the existing `/api/dashboard/production-pl`, `/api/dashboard` and `/api/dashboard/forecast-variance` (no new endpoints, read-only).
- HOD attendance: **PUT** `/api/attendance/<crewMemberId>/<date>` by a HOD → **403** `This person is not on your crew list for that week` for anyone not on their roster (not on the production that week, or archived).

---

## DECISIONS 8 DEC 2026 — attendance cost, scanner permissions, location list, timesheet invoices

Run `npm run migration:run` (`1796639719115-AssetLocationList`, then `1796639719116-BackfillAssetLocationsFromAssignedTo`). Until it runs, locations behave as before (any location accepted).

**Attendance → draft labour (Ben: no automatic timesheets, but costs show daily)**
- No new endpoint. Attendance IN days / OT for a crew member, production and week **with no timesheet yet** are priced like a timesheet (rate-card version for that week, commercial card, Sunday double time, OT rate; ex VAT, no meals/travel).
- **GET** `/api/cost-reports/<id>` (On a Price): `metrics.total_labour_costs` includes them; `labour_weekly[].crew[]` rows carry `attendance: true, days, ot_hours`. Labour CSV export includes them. As-at dates count only days up to that date. Cost Plus reports unchanged (same rule as draft timesheets).
- **GET** `/api/dashboard/production-pl`: `labour_attendance` per production (also inside `labour_unbooked` and `labour_charged`).
- As soon as any timesheet exists for that crew / production / week, its own total replaces the attendance figure (never both).

**Scanner permissions (Warren: Ben & Sian)**
- **POST** `/api/ladders/<id>/clear` — now MD, **Accountant** and Coordinator (guest / HOD → 403).
- **GET** `/api/assets-plant/locations[?all=true]` → `{ locations: [active names], items: [{ id, name, is_active, asset_count }], managed }`.
- **POST** `/api/assets-plant/locations` `{ "name": "Bay 3" }` (MD, Accountant, Coordinator) → **201** · **409** already on the list (any case) · **400** blank.
- **PATCH** `/api/assets-plant/locations/<locationId>` `{ "name": "Bay 3 (rear)" }` and/or `{ "is_active": false }` → **200** `{ location, records_renamed }`. Renaming also renames it on assets and ladders at that location; movement history keeps the old name. Hidden locations stay on the assets already there but can't be chosen.
- Moves, new assets and edits must use a listed location: **400** `{ code: "UNKNOWN_LOCATION" }` otherwise (case-insensitive; the listed spelling is stored). An asset already at a hidden/legacy location can still be edited without changing it.

**Review fixes (8 Dec 2026, migration `1796639719116-BackfillAssetLocationsFromAssignedTo`)**
- Older assets kept their location in "Assigned To" (`assignment_type: "location"`). The migration copies that text into `location` (only where `location` is empty) and adds those names to the location list. `assigned_to` and production assignments are untouched by the migration.
- Asset form: "Assigned To" is now **Assigned To Production** only. **PUT** `/api/assets-plant/<id>` from the form sends `assigned_to: <production id>, assignment_type: "production"` or `assigned_to: null, assignment_type: "location"`; where the asset is goes in `location`.
- **DELETE** `/api/assets-plant/<id>` → **200**, and also deletes the asset's photo and document files from S3 (rows cascade). A storage error is logged and doesn't block the delete.
- **POST** `/api/ladders/<id>/inspections` → `inspection_date` is today's **UK** date (was the server's UTC date, off by one between 00:00 and 01:00 in summer).

**Timesheet invoices**
- **POST** `/api/timesheets/<id>/attach-invoice` (form-data `invoice`) accepts PDF, JPEG, PNG and Word (`.doc`, `.docx`). Verification packs embed PDF / JPEG / PNG (type detected from the file content, so a PNG named `.jpg` still works) and show a page naming the Word file for Word invoices.

---

## 9 DEC 2026 — Fill timesheets from attendance · barcode labels

Run `npm run migration:run` (`1796639719117-TimesheetAttendanceFill`). Until it runs, the server adds the four columns on start-up so timesheet saves keep working.

**Fill from attendance (office presses a button — nothing is automatic)**
- **POST** `/api/timesheets/fill-from-attendance` `{ "production_id", "week_ending_date": "<Sunday>", "preview": true }` (MD, Accountant, Coordinator; guest/HOD → 403) → **200** `{ production, week_ending_date, preview, create[], refresh[], unchanged[], skipped[] }`. Each item: `{ crew_member_id, crew_number, name, days, ot_hours, timesheet_id?, reason? }`. Nothing is written.
- Same body with `"preview": false` → **201**, same shape; `create[].timesheet_id` filled in. Audit action `timesheets_filled_from_attendance`.
- Creates a **draft** for each crew member with ≥1 day IN and **no timesheet** for that production/week: days + OT from attendance, sets/meals/travel blank, priced by the normal calculator. **400** if the production is pre-production / complete / archived or the date isn't a Sunday.
- Pressing again only updates drafts that were filled from attendance **and not reviewed yet** (picks up HOD corrections). Any other timesheet is listed in `skipped` and never changed. Deactivated crew are skipped with a reason.
- Timesheets carry `attendance_filled_at` and `attendance_reviewed_at` (null = **Filled in by HOD · Needs review**). Saving the days (**PUT** `/api/timesheets/<id>/entries`) or a CSV import over it marks it reviewed.
- **POST** `/api/timesheets/mark-reviewed` `{ "ids": ["<timesheet id>", …] }` (1–500) → **200** `{ reviewed, ids }` (only filled, not-yet-reviewed ones count).
- The cost report already shows attendance as draft labour; after filling, the same money moves to the draft timesheets (never counted twice).

**Barcode labels (Code 128) — Assets/Plant and Ladders**
- **GET** `/api/scan/next-code` (office roles) → `{ "code": "CS-000123" }`: highest `CS-nnnnnn` on assets **and** ladders + 1. Not reserved — the save still checks uniqueness (**409** if taken).
- **POST** `/api/assets-plant/<id>/barcode` (office roles) → **200** `{ asset }` with the next code assigned; **409** `{ code: "HAS_BARCODE" }` if the asset already has one (existing codes are never replaced); **404** unknown asset. Audit action `asset_barcode_generated`.
- UI: Barcode column shows a scannable image (click → label to print or download as PNG). Assets without a code show **Generate barcode**; the asset and ladder forms have a **Generate** button.
- **Scanner** moved into **Assets & Hire → Scanner** (first tab; master spec §04 places the register in Assets & Hire). `/scan` redirects there; `/assets-hire?tab=<vehicles|hire|buildings|assets|it|ladders|containers|scanner>` opens a tab directly. No API change.
- Unknown code on the Scanner (MD/Accountant/Coordinator): **New asset with this code** / **New ladder** open the add form with the code filled in (spec: "unknown codes offer authorised registration … never silently create duplicates"). Guests can look up only.


**Crew ↔ production link (9 Dec 2026)**
- **DELETE** `/api/crew/<id>/productions/<productionId>` (MD, Accountant, Coordinator; guest/HOD → 403) → **200** `{ message, production_name, timesheets_kept }`; **404** if not linked. Removes the link only — timesheets, attendance and documents stay. Audit action `crew_unlinked_from_production`.
- After unlinking, the person drops off that production's HOD tablet from the next week; a week where they already have attendance or a timesheet still shows them, so nothing recorded disappears.
- **POST** `/api/crew/<id>/productions` for a production they're already linked to → **409** `Already linked to this production` (was a 500).
- HOD department = the **Trade** on the HOD's own crew record; the tablet lists linked crew whose Trade matches (case-insensitive).
- **GET** `/api/attendance` (tablet): crew rows carry `days_from: "attendance" | "timesheet"`. For a person whose timesheet that week is **finalised** (locked), `days` are the verified timesheet's days and OT (no money), so paid weeks show what was paid. Exports and the summary still use attendance as recorded.
---

## COMMON ERRORS REFERENCE

| Error | Status | Cause |
|-------|--------|-------|
| `Missing or invalid authorization header` | 401 | No Bearer token in request |
| `Invalid or expired token` | 401 | JWT expired (90min) or malformed |
| `Access denied for role X on METHOD /path` | 403 | RBAC policy blocks this role |
| `Crew member not found or not active...` | 400 | Crew must be in Crew DB with is_active = true |
| `A timesheet already exists for this crew member, production, and week` | 409 | Duplicate — one timesheet per crew/prod/week |
| `A pay run already exists for this production and week` | 409 | Can't create two pay runs for same week |
| `File too large. Maximum size is 20 MB.` | 400 | File upload exceeds 20MB limit |
| `File type not allowed` | 400 | Only pdf/jpg/png/doc/docx/xls/xlsx/csv/zip/txt |
| `Route not found` | 404 | Wrong URL path |

---

## POSTMAN COLLECTION STRUCTURE (recommended)

```
📁 CS HQ API
  📁 Auth
    POST Signup — MD
    POST Signup — Accountant
    POST Signup — Coordinator
    POST Login (MD)
    POST Login (Accountant)
    POST Login (Coordinator)
    GET  Me
    POST Refresh Token
    POST Logout
  📁 Productions (M7)
    POST Create Production
    GET  All Productions
    GET  Single Production
    PUT  Update Production
    POST Archive Production
    POST Add Set
    PUT  Update Set
    DELETE Delete Set
    GET  Sets List
    GET  Documents
    POST Upload Document
  📁 Purchase Orders (M1)
    POST Create PO
    PUT  Update PO
    GET  All POs
    GET  Single PO
    POST Submit PO
    POST Attach Invoice
    POST Approve PO
    DELETE Delete PO
  📁 Crew Database (M2)
    GET  Trades
    POST Create Carpenter
    POST Create Scenic Painter
    GET  All Crew
    GET  Single Crew Member
    PUT  Update Crew Member
    POST Link to Production
    POST Upload Document
    DELETE Delete Document
  📁 Timesheets (M3a)
    POST Create Timesheet (Carpenter)
    POST Create Timesheet (Painter)
    PUT  Save Entries
    GET  All Timesheets
    GET  Single Timesheet
    POST Bulk Distribute
    POST Attach Invoice
    POST Chase Invoices
    GET  Verification Pack
    POST Verify Timesheet
  📁 Pay Runs (M3b)
    POST Create Pay Run
    GET  All Pay Runs
    GET  Single Pay Run
    POST Process Pay Run
    GET  Export CSV
  📁 Cost Reports (M4)
    POST Add Invoice
    GET  Cost Report (Type 1)
    POST Set Cost Plus Budget
    GET  Cost Plus Report (Type 2)
  📁 Forecasting (M5)
    GET  BECTU Rates
    GET  Percentometer Ratios
    POST Percentometer Calculate
    PUT  Update Ratios (MD only)
    GET  Catalogue
    POST Add Catalogue Item
    PUT  Update Catalogue Item
    DELETE Delete Catalogue Item
    POST Create Forecast
    GET  All Forecasts
    GET  Single Forecast
    PUT  Update Forecast
    DELETE Delete Forecast
  📁 Dashboard (M6)
    GET  Full Dashboard
    GET  PO Spend
    GET  Productions Overview
  📁 RBAC Tests (403 checks)
    GET  Dashboard as Coordinator → 403
    POST Pay Run as Coordinator → 403
    GET  Cost Report as Coordinator → 403
    POST Approve PO as Coordinator → 403
    POST Create Production as Accountant → 403
    PUT  Percentometer Ratios as Accountant → 403
    POST Create PO as Accountant → 403
    GET  Productions (no token) → 401
    GET  Productions (bad token) → 401
```

---

*Updated for CS HQ v1.1.0 — May 2026 (TypeORM migrations, encryption, 3NF budget lines)*
