package gw.integration

uses gw.api.util.Logger
uses gw.api.database.Query
uses gw.api.util.DateUtil
uses gw.transaction.Transaction
uses gw.integration.error.ThirdPartyErrorHandler

/**
 * ThirdPartyClaimProcessor.gs
 * =============================
 * Core claim processing logic for the third-party sync batch.
 *
 * For each payload record:
 *  1. Extract claim number from payload
 *  2. Search for existing claim in ClaimCenter by claim number
 *  3. If found  → Update specific fields + create audit activity
 *  4. If not found → Create new claim
 *  5. All wrapped in retry logic (max 3) + error persistence
 *
 * Compatible: Guidewire ClaimCenter 9.x / 10.x / Cloud (Jasmine+)
 * Author    : Soumya | Senior Guidewire ClaimCenter Developer
 */
class ThirdPartyClaimProcessor {

  private static final var LOGGER = Logger.forCategory("ThirdPartyClaimProcessor")

  /**
   * Processes a single raw JSON payload record.
   * Wrapped in retry — called per record from the batch process.
   *
   * @param payload     Raw JSON string from third-party API
   * @param batchRunId  Unique batch run ID for error traceability
   */
  static function processRecord(payload : String, batchRunId : String) {
    ThirdPartyErrorHandler.executeWithRetry(payload, batchRunId, \ -> {
      var claimNumber = ThirdPartyClaimMapper.extractClaimNumber(payload)
      var refNumber   = ThirdPartyClaimMapper.extractReferenceNumber(payload)

      LOGGER.info("Processor: Processing record | claimNumber=" + claimNumber
        + " | ref=" + refNumber)

      if (claimNumber == null or claimNumber.isEmpty()) {
        throw new Exception("PARSE_ERROR: claimNumber missing from payload ref=" + refNumber)
      }

      var existingClaim = findClaimByNumber(claimNumber)

      if (existingClaim != null) {
        LOGGER.info("Processor: Match found — updating claim " + claimNumber)
        updateExistingClaim(existingClaim, payload)
      } else {
        LOGGER.info("Processor: No match — creating new claim for ref=" + refNumber)
        createNewClaim(payload)
      }
    })
  }

  /**
   * Processes a full list of records from one batch run.
   * Tracks success/failure counts and logs summary.
   *
   * @param records     List of raw JSON payload strings
   * @param batchRunId  Unique batch run ID
   */
  static function processAllRecords(records : List<String>, batchRunId : String) {
    var total   = records.size()
    var success = 0
    var failed  = 0

    LOGGER.info("Processor: Starting processing of " + total
      + " records | batchRunId=" + batchRunId)

    for (payload in records index i) {
      try {
        processRecord(payload, batchRunId)
        success++
        if ((i + 1) % 50 == 0) {
          LOGGER.info("Processor: Progress " + (i + 1) + "/" + total
            + " | success=" + success + " | failed=" + failed)
        }
      } catch (e : Exception) {
        // Error already persisted by ErrorHandler — count and continue
        failed++
        LOGGER.error("Processor: Record " + (i + 1) + " permanently failed"
          + " | error=" + e.Message)
      }
    }

    LOGGER.info("Processor: Completed batchRunId=" + batchRunId
      + " | total=" + total
      + " | success=" + success
      + " | failed=" + failed)
  }

  // ─── Match: Find Existing Claim ───────────────────────────────────────────

  private static function findClaimByNumber(claimNumber : String) : Claim {
    LOGGER.debug("Processor: Querying claim by number: " + claimNumber)
    var q = Query.make(Claim)
    q.compare("ClaimNumber", Relop.Equals, claimNumber)
    var results = q.select()
    if (results.Count > 0) {
      LOGGER.debug("Processor: Found existing claim: " + claimNumber)
      return results.first()
    }
    LOGGER.debug("Processor: No claim found for: " + claimNumber)
    return null
  }

  // ─── Update: Existing Claim ───────────────────────────────────────────────

  private static function updateExistingClaim(claim : Claim, payload : String) {
    Transaction.runWithNewBundle(\ bundle -> {
      var c = bundle.add(claim)
      ThirdPartyClaimMapper.mapToExistingClaim(payload, c)
      createUpdateAuditActivity(c)
      LOGGER.info("Processor: Claim updated successfully | "
        + claim.ClaimNumber
        + " | ref=" + c.ThirdPartyReferenceNumber)
    })
  }

  /**
   * Creates an audit trail activity on the claim after a third-party update.
   * Visible in ClaimCenter UI under Activities for the claim.
   */
  private static function createUpdateAuditActivity(claim : Claim) {
    var activity             = claim.newActivity()
    activity.ActivityPattern = ActivityPattern.finder.getActivityPatternByCode("general_note")
    activity.Subject         = "Third-Party Sync — Claim Updated"
    activity.Description     = "Claim updated by third-party batch sync."
                             + " | Ref: " + claim.ThirdPartyReferenceNumber
                             + " | BatchTime: " + DateUtil.currentDate().format("yyyy-MM-dd HH:mm:ss")
    activity.Status          = ActivityStatus.TC_COMPLETE
    activity.TargetDate      = DateUtil.currentDate()
    LOGGER.debug("Processor: Audit activity created for claim " + claim.ClaimNumber)
  }

  // ─── Create: New Claim ────────────────────────────────────────────────────

  private static function createNewClaim(payload : String) {
    Transaction.runWithNewBundle(\ bundle -> {
      var claim    = new Claim()
      ThirdPartyClaimMapper.mapToNewClaim(payload, claim)
      claim.State  = ClaimState.TC_OPEN
      bundle.add(claim)
      LOGGER.info("Processor: New claim created"
        + " | ref=" + claim.ThirdPartyReferenceNumber
        + " | lossDate=" + claim.LossDate?.format("yyyy-MM-dd"))
    })
  }
}
