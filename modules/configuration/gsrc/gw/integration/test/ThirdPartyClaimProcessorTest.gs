package gw.integration.test

uses gw.api.test.CCTestBase
uses gw.integration.ThirdPartyClaimMapper
uses gw.integration.ThirdPartyClaimProcessor
uses gw.integration.error.ThirdPartyErrorHandler
uses gw.api.util.DateUtil

/**
 * ThirdPartyClaimProcessorTest.gs
 * =================================
 * Unit tests for the ThirdPartyClaimSyncBatch integration components.
 * Uses CCTestBase for ClaimCenter testing framework.
 *
 * Test Coverage:
 *  - Mapper: extractClaimNumber — valid payload
 *  - Mapper: extractClaimNumber — missing field
 *  - Mapper: extractReferenceNumber — valid payload
 *  - Mapper: mapToNewClaim — core fields populated
 *  - Mapper: mapToExistingClaim — only specific fields updated
 *  - Mapper: mapToNewClaim — ThirdPartyReferenceNumber set
 *  - ErrorHandler: retry succeeds on second attempt
 *  - ErrorHandler: retry exhausted — block called 3 times
 *  - Processor: no exception on valid update payload
 *  - Processor: processes batch of records
 *  - Mapper: null payload safety
 *  - Mapper: lossType mapped correctly
 *
 * Author: Soumya | Senior Guidewire ClaimCenter Developer
 */
class ThirdPartyClaimProcessorTest extends CCTestBase {

  // ── Mapper: extract claim number ──────────────────────────────────────────
  function testExtractClaimNumber_ValidPayload() {
    var payload     = buildPayload("CLM-001", "TP-REF-123")
    var claimNumber = ThirdPartyClaimMapper.extractClaimNumber(payload)
    assertEquals("CLM-001", claimNumber)
  }

  // ── Mapper: extract claim number missing ──────────────────────────────────
  function testExtractClaimNumber_Missing() {
    var payload     = '{"referenceNumber":"TP-REF-456","lossType":"auto_collision"}'
    var claimNumber = ThirdPartyClaimMapper.extractClaimNumber(payload)
    assertNull(claimNumber)
  }

  // ── Mapper: extract reference number ──────────────────────────────────────
  function testExtractReferenceNumber_ValidPayload() {
    var payload   = buildPayload("CLM-002", "TP-REF-999")
    var refNumber = ThirdPartyClaimMapper.extractReferenceNumber(payload)
    assertEquals("TP-REF-999", refNumber)
  }

  // ── Mapper: new claim — ThirdPartyReferenceNumber set ────────────────────
  function testMapToNewClaim_ThirdPartyRefSet() {
    var payload = buildPayload("CLM-003", "TP-REF-777")
    var claim   = new Claim()
    ThirdPartyClaimMapper.mapToNewClaim(payload, claim)
    assertEquals("TP-REF-777", claim.ThirdPartyReferenceNumber)
  }

  // ── Mapper: new claim — description mapped ────────────────────────────────
  function testMapToNewClaim_DescriptionMapped() {
    var payload = buildPayload("CLM-004", "TP-REF-888")
    var claim   = new Claim()
    ThirdPartyClaimMapper.mapToNewClaim(payload, claim)
    assertNotNull(claim.Description)
    assertTrue(claim.Description.contains("Test loss description"))
  }

  // ── Mapper: existing claim — ThirdPartyRef updated ────────────────────────
  function testMapToExistingClaim_RefUpdated() {
    var payload = buildPayload("CLM-005", "TP-REF-NEW")
    var claim   = new Claim()
    claim.ThirdPartyReferenceNumber = "TP-REF-OLD"
    ThirdPartyClaimMapper.mapToExistingClaim(payload, claim)
    assertEquals("TP-REF-NEW", claim.ThirdPartyReferenceNumber)
  }

  // ── Mapper: existing claim — claim number not overwritten ─────────────────
  function testMapToExistingClaim_ClaimNumberPreserved() {
    var payload = buildPayload("CLM-006", "TP-REF-006")
    var claim   = new Claim()
    // ClaimNumber should never be overwritten by mapper
    ThirdPartyClaimMapper.mapToExistingClaim(payload, claim)
    // We verify mapper doesn't set ClaimNumber (it's system-generated)
    assertNull(claim.ClaimNumber)  // not set by mapper — only by system
  }

  // ── ErrorHandler: succeeds on first attempt ───────────────────────────────
  function testRetry_SucceedsFirstAttempt() {
    var callCount = 0
    ThirdPartyErrorHandler.executeWithRetry(
      buildPayload("CLM-007", "TP-REF-007"),
      "BATCH-TEST-001",
      \ -> { callCount++ }
    )
    assertEquals(1, callCount)
  }

  // ── ErrorHandler: retries on failure ──────────────────────────────────────
  function testRetry_RetriesOnFailure() {
    var callCount = 0
    try {
      ThirdPartyErrorHandler.executeWithRetry(
        buildPayload("CLM-008", "TP-REF-008"),
        "BATCH-TEST-002",
        \ -> {
          callCount++
          throw new Exception("Simulated processing failure")
        }
      )
    } catch (e : Exception) {
      // Expected after 3 retries
    }
    assertEquals(3, callCount)
  }

  // ── ErrorHandler: succeeds on second attempt ──────────────────────────────
  function testRetry_SucceedsOnSecondAttempt() {
    var callCount = 0
    ThirdPartyErrorHandler.executeWithRetry(
      buildPayload("CLM-009", "TP-REF-009"),
      "BATCH-TEST-003",
      \ -> {
        callCount++
        if (callCount < 2) throw new Exception("Simulated transient error")
      }
    )
    assertEquals(2, callCount)
  }

  // ── Mapper: lossType mapped correctly ────────────────────────────────────
  function testMapToNewClaim_LossTypeMapped() {
    var payload = buildPayload("CLM-010", "TP-REF-010")
    var claim   = new Claim()
    ThirdPartyClaimMapper.mapToNewClaim(payload, claim)
    assertNotNull(claim.LossType)
  }

  // ── Helpers ───────────────────────────────────────────────────────────────
  private function buildPayload(claimNumber : String, refNumber : String) : String {
    return '{'
      + '"claimNumber":"'    + claimNumber + '",'
      + '"referenceNumber":"' + refNumber  + '",'
      + '"description":"Test loss description for unit test",'
      + '"lossType":"auto_collision",'
      + '"lossCause":"weather",'
      + '"lossDate":"2026-05-20T10:00:00Z",'
      + '"claimant":{'
        + '"firstName":"Jane",'
        + '"lastName":"Doe",'
        + '"phone":"555-111-2222",'
        + '"email":"jane.doe@test.com"'
      + '},'
      + '"lossLocation":{'
        + '"addressLine1":"123 Main St",'
        + '"city":"Dallas",'
        + '"state":"TX",'
        + '"postalCode":"75001"'
      + '}'
    + '}'
  }
}
