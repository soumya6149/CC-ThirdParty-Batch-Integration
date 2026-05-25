# Changelog

## [1.0.0] - 2026-05-24

### Added
- `ThirdPartyClaimSyncBatch.gs` — Batch orchestrator (5-min schedule)
- `ThirdPartyRestClient.gs` — OAuth 2.0 + paginated REST client
- `ThirdPartyOAuthHelper.gs` — Token fetch, cache, auto-refresh
- `ThirdPartyClaimProcessor.gs` — Match → update or create logic + audit activity
- `ThirdPartyClaimMapper.gs` — JSON to Claim field mapping
- `ThirdPartyErrorHandler.gs` — 3-retry exponential backoff + error persistence
- `Claim.eti` — ThirdPartyReferenceNumber custom field
- `ThirdPartyClaimError.eti` — Custom error table (12 fields)
- `ThirdPartyClaimSyncBatch.xml` — Batch registration (cron: 0 0/5 * * * ?)
- `ThirdPartyClaimProcessorTest.gs` — 12 CCTestBase unit tests
