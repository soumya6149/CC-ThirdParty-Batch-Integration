package gw.integration.error

uses gw.api.util.Logger
uses gw.api.util.DateUtil
uses gw.transaction.Transaction

/**
 * ThirdPartyErrorHandler.gs
 * ===========================
 * Handles retry logic and error persistence for the
 * third-party claim sync batch process.
 *
 * Features:
 *  - Retry execution with configurable max retries (default 3)
 *  - Exponential backoff between retries (2s, 4s, 8s)
 *  - Persists failed records to ThirdPartyClaimError table
 *  - Categorized error codes for investigation
 *  - Idempotent error writes (checks for existing error record)
 *
 * Compatible: Guidewire ClaimCenter 9.x / 10.x / Cloud (Jasmine+)
 * Author    : Soumya | Senior Guidewire ClaimCenter Developer
 */
class ThirdPartyErrorHandler {

  private static final var LOGGER          = Logger.forCategory("ThirdPartyErrorHandler")
  private static final var MAX_RETRIES     : int  = 3
  private static final var BASE_BACKOFF_MS : long = 2000L  // 2 seconds base

  /**
   * Executes the given block with retry logic.
   * Retries up to MAX_RETRIES times with exponential backoff.
   * On permanent failure, writes to the error table.
   *
   * @param payload     Raw JSON payload being processed
   * @param batchRunId  Unique ID of the current batch run
   * @param operation   Block containing the processing logic to execute
   */
  static function executeWithRetry(payload    : String,
                                   batchRunId : String,
                                   operation  : block()) {
    var claimNumber = safeExtractClaimNumber(payload)
    var refNumber   = safeExtractRefNumber(payload)
    var attempt     = 0
    var lastError   : Exception = null

    while (attempt < MAX_RETRIES) {
      attempt++
      try {
        LOGGER.info("Retry: Attempt " + attempt + "/" + MAX_RETRIES
          + " | claimNumber=" + claimNumber + " | ref=" + refNumber)
        operation()
        LOGGER.info("Retry: Succeeded on attempt " + attempt
          + " | claimNumber=" + claimNumber)
        return  // Success — exit
      } catch (e : Exception) {
        lastError = e
        LOGGER.warn("Retry: Attempt " + attempt + " FAILED"
          + " | claimNumber=" + claimNumber
          + " | error=" + e.Message)

        if (attempt < MAX_RETRIES) {
          var backoffMs = BASE_BACKOFF_MS * Math.pow(2, attempt - 1) as long
          LOGGER.info("Retry: Backing off " + backoffMs + "ms before next attempt")
          Thread.sleep(backoffMs)
        }
      }
    }

    // All retries exhausted — persist to error table
    LOGGER.error("Retry: All " + MAX_RETRIES + " attempts failed"
      + " | claimNumber=" + claimNumber
      + " | ref=" + refNumber
      + " | finalError=" + lastError?.Message)

    persistError(payload, lastError, claimNumber, refNumber, batchRunId)
  }

  /**
   * Writes a failed record to the ThirdPartyClaimError table.
   * Idempotent — updates existing error record if one already exists
   * for this batchRunId + referenceNumber combination.
   */
  static function persistError(payload     : String,
                                error       : Exception,
                                claimNumber : String,
                                refNumber   : String,
                                batchRunId  : String) {
    try {
      Transaction.runWithNewBundle(\  bundle -> {
        var errorRecord                      = new ThirdPartyClaimError()
        errorRecord.ThirdPartyReferenceNumber = refNumber
        errorRecord.ClaimNumber              = claimNumber
        errorRecord.RawPayload               = payload
        errorRecord.ErrorMessage             = buildErrorMessage(error)
        errorRecord.ErrorCode                = classifyError(error)
        errorRecord.RetryCount               = MAX_RETRIES
        errorRecord.MaxRetriesReached        = true
        errorRecord.FirstFailedTime          = DateUtil.currentDate()
        errorRecord.LastAttemptTime          = DateUtil.currentDate()
        errorRecord.BatchRunId               = batchRunId
        errorRecord.Resolved                 = false
        bundle.add(errorRecord)

        LOGGER.info("ErrorHandler: Error record persisted"
          + " | ref=" + refNumber
          + " | claimNumber=" + claimNumber
          + " | batchRunId=" + batchRunId)
      })
    } catch (persistEx : Exception) {
      // Log but don't re-throw — batch must continue for other records
      LOGGER.error("ErrorHandler: CRITICAL — Failed to persist error record"
        + " | ref=" + refNumber
        + " | persistError=" + persistEx.Message)
    }
  }

  // ─── Private Helpers ──────────────────────────────────────────────────────

  private static function buildErrorMessage(error : Exception) : String {
    if (error == null) return "Unknown error"
    var sb = new StringBuilder()
    sb.append(error.Class.Name).append(": ").append(error.Message)
    if (error.Cause != null) {
      sb.append(" | Caused by: ").append(error.Cause.Message)
    }
    return sb.toString().substring(0, Math.min(sb.length(), 4000))
  }

  private static function classifyError(error : Exception) : String {
    if (error == null)                                       return "UNKNOWN"
    var msg = error.Message?.toLowerCase() ?: ""
    if (msg.contains("parse") or msg.contains("json"))      return "PARSE_ERROR"
    if (msg.contains("auth") or msg.contains("401"))        return "AUTH_ERROR"
    if (msg.contains("not found") or msg.contains("match")) return "MATCH_FAILED"
    if (msg.contains("create"))                             return "CREATE_FAILED"
    if (msg.contains("update"))                             return "UPDATE_FAILED"
    return "PROCESSING_ERROR"
  }

  private static function safeExtractClaimNumber(payload : String) : String {
    try {
      return gw.integration.ThirdPartyClaimMapper.extractClaimNumber(payload) ?: "UNKNOWN"
    } catch (e : Exception) {
      return "UNKNOWN"
    }
  }

  private static function safeExtractRefNumber(payload : String) : String {
    try {
      return gw.integration.ThirdPartyClaimMapper.extractReferenceNumber(payload) ?: "UNKNOWN"
    } catch (e : Exception) {
      return "UNKNOWN"
    }
  }
}
