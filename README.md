# Guidewire ClaimCenter — Third-Party Batch Integration

[![Guidewire ClaimCenter](https://img.shields.io/badge/Guidewire-ClaimCenter-orange?style=flat-square)](https://www.guidewire.com)
[![Language: Gosu](https://img.shields.io/badge/Language-Gosu-blue?style=flat-square)](https://gosu-lang.github.io/)
[![REST API](https://img.shields.io/badge/Integration-REST%20%7C%20OAuth%202.0-blue?style=flat-square)]()
[![Batch](https://img.shields.io/badge/Schedule-Every%205%20Minutes-green?style=flat-square)]()
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)

---

A Guidewire ClaimCenter batch integration that synchronizes FNOL and claim records from a third-party external system every 5 minutes. Uses paginated REST API calls with OAuth 2.0 authentication, processes the past 24 hours of workload, upserts claims in ClaimCenter, and persists failures to a custom error table with retry logic.

---

## Business Problem Solved

Insurance carriers receive FNOL and claim updates from third-party systems (TPAs, repair networks, legal systems). Manual syncing is error-prone and slow. This batch integration automates the sync with:

- Paginated REST API consumption (handles millions of records safely)
- Smart claim matching — update existing or create new
- OAuth 2.0 token management with auto-refresh
- Per-record retry with exponential backoff (max 3 retries)
- Full audit trail — activity created on every updated claim
- Persistent error table for failed records

---

## Architecture

```
ClaimCenter Batch Framework (every 5 min)
              │
              ▼
┌─────────────────────────────────────┐
│   ThirdPartyClaimSyncBatch.gs       │  ← Batch entry point, orchestrator
│   BatchRunId: BATCH-20260524-183000 │
└─────────────┬───────────────────────┘
              │
              ▼
┌─────────────────────────────────────┐
│   ThirdPartyRestClient.gs           │  ← OAuth + Paginated REST calls
│   Pages: /api/v1/claims             │    Fetches past 24hrs, 100/page
│   Auth: Bearer Token (OAuth 2.0)    │
└─────────────┬───────────────────────┘
              │  List<String> (raw JSON records)
              ▼
┌─────────────────────────────────────┐
│   ThirdPartyClaimProcessor.gs       │  ← Per-record: Match → Update / Create
│   Match: by ClaimNumber             │
│   Update: loss details, claimant,   │
│           contact, ThirdPartyRef    │
│   Create: full new claim            │
└─────────────┬───────────────────────┘
              │  on failure
              ▼
┌─────────────────────────────────────┐
│   ThirdPartyErrorHandler.gs         │  ← Retry (max 3, exponential backoff)
│   Backoff: 2s → 4s → 8s            │    Persists to ThirdPartyClaimError
└─────────────────────────────────────┘
```

---

## Project Structure

```
CC-ThirdParty-Batch-Integration/
│
├── modules/configuration/
│   ├── config/
│   │   ├── entity/
│   │   │   ├── Claim.eti                              # ThirdPartyReferenceNumber field
│   │   │   └── ThirdPartyClaimError.eti               # Custom error table entity
│   │   └── BatchProcesses/
│   │       └── ThirdPartyClaimSyncBatch.xml           # Batch registration (5-min schedule)
│   │
│   └── gsrc/gw/integration/
│       ├── ThirdPartyClaimSyncBatch.gs                # Batch orchestrator
│       ├── ThirdPartyRestClient.gs                    # OAuth + REST + Pagination
│       ├── ThirdPartyOAuthHelper.gs                   # Token fetch, cache, refresh
│       ├── ThirdPartyClaimProcessor.gs                # Match → Update or Create
│       ├── ThirdPartyClaimMapper.gs                   # JSON → Claim field mapping
│       ├── error/
│       │   └── ThirdPartyErrorHandler.gs              # Retry + error persistence
│       └── test/
│           └── ThirdPartyClaimProcessorTest.gs        # 12 CCTestBase unit tests
│
├── README.md
├── CHANGELOG.md
├── LICENSE
└── .gitignore
```

---

## Execution Flow

```
Every 5 Minutes
      │
      ▼
[1] Generate BatchRunId (BATCH-20260524-183000-4521)
      │
      ▼
[2] OAuth: Get/refresh access token → Bearer eyJ...
      │
      ▼
[3] REST: GET /api/v1/claims?since=<24hrs_ago>&page=1&pageSize=100
      │   → hasMore=true → page 2 → page 3 → ... → hasMore=false
      │
      ▼
[4] For each record:
    │
    ├── Extract claimNumber from payload
    ├── Query ClaimCenter: SELECT * FROM Claim WHERE ClaimNumber = ?
    │
    ├── FOUND  → Update: LossDate, LossType, LossCause, Description,
    │            ClaimantInfo, ContactDetails, ThirdPartyReferenceNumber
    │            → Create audit activity on claim
    │
    └── NOT FOUND → Create new Claim with all mapped fields
          │
          on error → Retry (attempt 1 → wait 2s → attempt 2 → wait 4s → attempt 3)
          │
          permanent failure → INSERT INTO ThirdPartyClaimError
                              (RawPayload, ErrorMessage, RetryCount=3, BatchRunId)
      │
      ▼
[5] Log batch summary: total / success / failed / duration
```

---

## Components

### `ThirdPartyClaimSyncBatch.gs` — Orchestrator
| Method | Purpose |
|---|---|
| `doWork()` | Main entry: fetch → process → summarize |
| `generateBatchRunId()` | Unique ID per run for traceability |
| `logBatchSummary()` | Structured completion log |

### `ThirdPartyRestClient.gs` — API Client
| Method | Purpose |
|---|---|
| `fetchAllClaimsForPast24Hours()` | Iterates all pages; returns full record list |
| `fetchClaimsPage(page, pageSize)` | Fetches single page with since= filter |
| `executeGet(url, retryOn401)` | HTTP GET with 401 token refresh logic |

### `ThirdPartyOAuthHelper.gs` — Token Management
| Method | Purpose |
|---|---|
| `getAccessToken()` | Returns cached or new token |
| `refreshToken()` | Forces new token fetch (called on 401) |

### `ThirdPartyClaimProcessor.gs` — Upsert Logic
| Method | Purpose |
|---|---|
| `processRecord(payload, batchRunId)` | Single record: match → update or create |
| `processAllRecords(records, batchRunId)` | Processes full page list with progress logging |
| `findClaimByNumber(claimNumber)` | Query CC by claim number |
| `updateExistingClaim(claim, payload)` | Update specific fields + audit activity |
| `createNewClaim(payload)` | Create new Claim entity |

### `ThirdPartyErrorHandler.gs` — Retry + Error Persistence
| Method | Purpose |
|---|---|
| `executeWithRetry(payload, batchRunId, block)` | Wraps any operation with 3-retry + backoff |
| `persistError(...)` | Writes failed record to ThirdPartyClaimError table |
| `classifyError(error)` | Categorizes: PARSE_ERROR / AUTH_ERROR / MATCH_FAILED / etc. |

---

## Custom Fields & Entities

### `Claim.eti` — Extension
| Field | Type | Description |
|---|---|---|
| `ThirdPartyReferenceNumber` | varchar(100) | External system reference ID |

### `ThirdPartyClaimError.eti` — Error Table
| Field | Type | Description |
|---|---|---|
| `ThirdPartyReferenceNumber` | varchar(100) | 3rd party ref of failed record |
| `ClaimNumber` | varchar(50) | CC claim number if matched |
| `RawPayload` | mediumtext | Full JSON payload |
| `ErrorMessage` | mediumtext | Exception + stack trace |
| `ErrorCode` | varchar(50) | PARSE_ERROR / AUTH_ERROR / etc. |
| `RetryCount` | integer | Number of attempts (max 3) |
| `MaxRetriesReached` | boolean | True when all retries exhausted |
| `FirstFailedTime` | datetime | First failure timestamp |
| `BatchRunId` | varchar(100) | Which batch run produced this error |
| `Resolved` | boolean | Manual resolution flag |

---

## Configuration Keys

Add to `ClaimCenter config.xml` or `application.properties`:

```properties
# OAuth
thirdparty.oauth.tokenUrl=https://auth.thirdparty.com/oauth/token
thirdparty.oauth.clientId=YOUR_CLIENT_ID
thirdparty.oauth.clientSecret=YOUR_CLIENT_SECRET
thirdparty.oauth.scope=claims:read

# REST API
thirdparty.api.baseUrl=https://api.thirdparty.com
thirdparty.api.claimsPath=/api/v1/claims
thirdparty.api.pageSize=100
```

---

## How to Deploy

```bash
git clone https://github.com/soumya6149/CC-ThirdParty-Batch-Integration.git
cp -r modules/ <your-cc-project>/

# In Guidewire Studio:
# 1. Refresh project → entity extensions auto-register
# 2. Run DB schema update to create ThirdPartyClaimError table
# 3. Add ThirdPartyReferenceNumber to Claim screens (optional)
# 4. Set config keys in application.properties
# 5. Build + deploy → batch auto-starts on schedule
```

---

## Retry & Backoff Strategy

| Attempt | Delay Before | Action |
|---|---|---|
| 1 | None | First try |
| 2 | 2 seconds | First retry |
| 3 | 4 seconds | Second retry |
| Exhausted | 8 seconds (waited) | Persist to error table |

---

## Related Projects

| Repo | Description |
|---|---|
| [C-Custom-FNOL-Wizard](https://github.com/soumya6149/C-Custom-FNOL-Wizard) | ClaimCenter 4-step FNOL intake wizard |
| [CC-Assignment-Rules](https://github.com/soumya6149/CC-Assignment-Rules) | ClaimCenter claim routing rules |
| [PC-Underwriting-Rules](https://github.com/soumya6149/PC-Underwriting-Rules) | PolicyCenter UW eligibility + risk scoring |

---

## Compatibility

| Version | Status |
|---|---|
| ClaimCenter 9.x (On-Premise) | ✅ Compatible |
| ClaimCenter 10.x (On-Premise) | ✅ Compatible |
| ClaimCenter Cloud (Jasmine+) | ✅ Compatible |

---

## Author

**Soumya** — Senior Guidewire Developer (ClaimCenter + PolicyCenter)
🔗 [LinkedIn](https://linkedin.com/in/soumya6149) | 💻 [GitHub](https://github.com/soumya6149)

---

## License

MIT License — see [LICENSE](LICENSE) for details.
