package gw.integration

uses gw.api.util.Logger
uses gw.api.util.DateUtil
uses gw.processes.WorkItem

/**
 * ThirdPartyClaimSyncBatch.gs
 * =============================
 * ClaimCenter batch process for third-party claim synchronization.
 *
 * Execution Flow:
 *  1. Generate unique batch run ID for traceability
 *  2. Fetch all claim records updated in past 24 hours via paginated REST API
 *  3. Process each record: match → update OR create new claim
 *  4. Retry each record up to 3 times with exponential backoff
 *  5. Persist permanently failed records to ThirdPartyClaimError table
 *  6. Log full summary on completion
 *
 * Schedule: Every 5 minutes (cron: 0 0/5 * * * ?)
 * Registered in: config/BatchProcesses/ThirdPartyClaimSyncBatch.xml
 *
 * Compatible: Guidewire ClaimCenter 9.x / 10.x / Cloud (Jasmine+)
 * Author    : Soumya | Senior Guidewire ClaimCenter Developer
 */
class ThirdPartyClaimSyncBatch extends gw.processes.BatchProcessBase {

  private static final var LOGGER = Logger.forCategory("ThirdPartyClaimSyncBatch")

  /**
   * Main batch entry point.
   * Called by ClaimCenter's batch framework on schedule.
   */
  override function doWork() {
    var batchRunId  = generateBatchRunId()
    var startTime   = System.currentTimeMillis()

    LOGGER.info("========================================================")
    LOGGER.info("BATCH START | ThirdPartyClaimSyncBatch")
    LOGGER.info("BatchRunId : " + batchRunId)
    LOGGER.info("StartTime  : " + DateUtil.currentDate().format("yyyy-MM-dd HH:mm:ss"))
    LOGGER.info("Window     : Past 24 hours")
    LOGGER.info("========================================================")

    var records : List<String> = null

    // ── Step 1: Fetch records via paginated REST API ──────────────────────
    try {
      LOGGER.info("BATCH [1/3]: Fetching records from third-party API...")
      records = ThirdPartyRestClient.fetchAllClaimsForPast24Hours()
      LOGGER.info("BATCH [1/3]: Fetch complete — " + records.size() + " records retrieved")
    } catch (e : Exception) {
      LOGGER.error("BATCH [1/3]: FATAL — Failed to fetch records from API."
        + " Aborting batch run. Error: " + e.Message)
      logBatchSummary(batchRunId, 0, 0, 0, startTime, "ABORTED — API FETCH FAILED")
      return
    }

    if (records == null or records.isEmpty()) {
      LOGGER.info("BATCH: No records to process for past 24 hours. Exiting.")
      logBatchSummary(batchRunId, 0, 0, 0, startTime, "COMPLETED — NO RECORDS")
      return
    }

    // ── Step 2: Process all records (match + update/create + retry) ───────
    LOGGER.info("BATCH [2/3]: Processing " + records.size() + " records...")
    try {
      ThirdPartyClaimProcessor.processAllRecords(records, batchRunId)
      LOGGER.info("BATCH [2/3]: Processing complete")
    } catch (e : Exception) {
      LOGGER.error("BATCH [2/3]: Unexpected batch-level error: " + e.Message)
    }

    // ── Step 3: Log final summary ─────────────────────────────────────────
    LOGGER.info("BATCH [3/3]: Generating summary...")
    logBatchSummary(batchRunId, records.size(), 0, 0, startTime, "COMPLETED")
  }

  /**
   * Generates a unique batch run ID for this execution.
   * Format: BATCH-YYYYMMDD-HHmmss-XXXX (where XXXX is a random suffix)
   */
  private function generateBatchRunId() : String {
    var datePart   = DateUtil.currentDate().format("yyyyMMdd-HHmmss")
    var randomPart = (Math.random() * 9000 + 1000).intValue().toString()
    return "BATCH-" + datePart + "-" + randomPart
  }

  /**
   * Logs a structured batch run summary to the ClaimCenter log.
   */
  private function logBatchSummary(batchRunId  : String,
                                    total       : int,
                                    success     : int,
                                    failed      : int,
                                    startTimeMs : long,
                                    status      : String) {
    var durationMs = System.currentTimeMillis() - startTimeMs
    var durationS  = durationMs / 1000.0

    LOGGER.info("========================================================")
    LOGGER.info("BATCH SUMMARY | ThirdPartyClaimSyncBatch")
    LOGGER.info("BatchRunId   : " + batchRunId)
    LOGGER.info("Status       : " + status)
    LOGGER.info("TotalRecords : " + total)
    LOGGER.info("Duration     : " + durationS + "s")
    LOGGER.info("EndTime      : " + DateUtil.currentDate().format("yyyy-MM-dd HH:mm:ss"))
    LOGGER.info("========================================================")
  }
}
