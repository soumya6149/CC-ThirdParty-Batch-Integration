package gw.integration

uses gw.api.util.Logger
uses java.net.URL
uses java.net.HttpURLConnection
uses java.io.BufferedReader
uses java.io.InputStreamReader
uses gw.api.json.JSONParser
uses gw.api.util.DateUtil

/**
 * ThirdPartyRestClient.gs
 * =========================
 * REST API client for the third-party external claim system.
 *
 * Features:
 *  - OAuth 2.0 Bearer token authentication
 *  - Paginated API calls (page + pageSize)
 *  - 24-hour lookback window per batch run
 *  - Automatic 401 token refresh and single retry
 *  - Configurable page size and base URL
 *  - Structured response model: ThirdPartyPage
 *
 * Configuration keys:
 *  - thirdparty.api.baseUrl      : Base API URL
 *  - thirdparty.api.claimsPath   : Claims endpoint path (e.g. /api/v1/claims)
 *  - thirdparty.api.pageSize     : Records per page (default 100)
 *
 * Compatible: Guidewire ClaimCenter 9.x / 10.x / Cloud (Jasmine+)
 * Author    : Soumya | Senior Guidewire ClaimCenter Developer
 */
class ThirdPartyRestClient {

  private static final var LOGGER          = Logger.forCategory("ThirdPartyRestClient")
  private static final var DEFAULT_PAGE_SIZE : int = 100
  private static final var CONNECT_TIMEOUT   : int = 15000  // 15 seconds
  private static final var READ_TIMEOUT      : int = 30000  // 30 seconds

  /**
   * Fetches one page of claim records updated in the past 24 hours.
   *
   * @param page      Page number (1-based)
   * @param pageSize  Number of records per page
   * @return          ThirdPartyPage containing records + pagination metadata
   */
  static function fetchClaimsPage(page : int, pageSize : int) : ThirdPartyPage {
    var sinceDate = DateUtil.addSeconds(DateUtil.currentDate(), -86400)  // past 24 hours
    var since     = sinceDate.format("yyyy-MM-dd'T'HH:mm:ss'Z'")
    var baseUrl   = getConfig("thirdparty.api.baseUrl")
    var path      = getConfig("thirdparty.api.claimsPath")
    var url       = baseUrl + path
                  + "?since=" + since
                  + "&page="  + page
                  + "&pageSize=" + pageSize

    LOGGER.info("REST: Fetching page " + page + " | pageSize=" + pageSize
      + " | since=" + since)

    return executeGet(url, true)
  }

  /**
   * Fetches all pages for the past 24 hours and returns full record list.
   * Iterates pages until hasMore = false.
   *
   * @return  List of all raw JSON record strings
   */
  static function fetchAllClaimsForPast24Hours() : List<String> {
    var allRecords = new java.util.ArrayList<String>()
    var pageSize   = getPageSize()
    var page       = 1
    var hasMore    = true

    while (hasMore) {
      LOGGER.info("REST: Fetching page " + page + " of third-party claims")
      var result = fetchClaimsPage(page, pageSize)
      allRecords.addAll(result.Records)
      hasMore = result.HasMore
      LOGGER.info("REST: Page " + page + " fetched — "
        + result.Records.size() + " records | hasMore=" + hasMore)
      page++

      // Safety cap — prevent infinite loop if API has a bug
      if (page > 1000) {
        LOGGER.warn("REST: Page cap (1000) reached — stopping pagination. "
          + "Total records fetched: " + allRecords.size())
        break
      }
    }

    LOGGER.info("REST: All pages fetched — Total records: " + allRecords.size())
    return allRecords
  }

  // ─── Private Helpers ──────────────────────────────────────────────────────

  private static function executeGet(url : String, retryOn401 : boolean) : ThirdPartyPage {
    var connection : HttpURLConnection = null
    try {
      var token  = ThirdPartyOAuthHelper.getAccessToken()
      var conn   = new URL(url).openConnection() as HttpURLConnection
      connection = conn
      connection.setRequestMethod("GET")
      connection.setRequestProperty("Authorization", "Bearer " + token)
      connection.setRequestProperty("Accept", "application/json")
      connection.setConnectTimeout(CONNECT_TIMEOUT)
      connection.setReadTimeout(READ_TIMEOUT)

      var responseCode = connection.getResponseCode()

      // Handle 401 — refresh token and retry once
      if (responseCode == 401 and retryOn401) {
        LOGGER.warn("REST: 401 Unauthorized — refreshing OAuth token and retrying")
        connection.disconnect()
        ThirdPartyOAuthHelper.refreshToken()
        return executeGet(url, false)
      }

      if (responseCode != 200) {
        throw new Exception("REST API returned HTTP " + responseCode + " for URL: " + url)
      }

      var reader   = new BufferedReader(new InputStreamReader(connection.getInputStream()))
      var response = new StringBuilder()
      var line     : String
      while ((line = reader.readLine()) != null) {
        response.append(line)
      }
      reader.close()

      return parsePageResponse(response.toString())

    } finally {
      if (connection != null) connection.disconnect()
    }
  }

  /**
   * Parses the paginated API response JSON into a ThirdPartyPage model.
   *
   * Expected response format:
   * {
   *   "page"    : 1,
   *   "pageSize": 100,
   *   "total"   : 1500,
   *   "hasMore" : true,
   *   "data"    : [ { ...claim record... }, ... ]
   * }
   */
  private static function parsePageResponse(responseJson : String) : ThirdPartyPage {
    var json     = JSONParser.parseObject(responseJson)
    var page     = new ThirdPartyPage()
    page.Page    = json.get("page")    as Integer ?: 1
    page.HasMore = json.get("hasMore") as Boolean ?: false
    page.Total   = json.get("total")   as Integer ?: 0
    page.Records = new java.util.ArrayList<String>()

    var dataArray = json.get("data") as java.util.List
    if (dataArray != null) {
      for (record in dataArray) {
        page.Records.add(record.toString())
      }
    }
    return page
  }

  private static function getPageSize() : int {
    var configured = getConfig("thirdparty.api.pageSize")
    return configured != null ? Integer.parseInt(configured) : DEFAULT_PAGE_SIZE
  }

  private static function getConfig(key : String) : String {
    return gw.api.system.CCConfigParameters.getParameter(key)
  }
}

/**
 * Simple value object representing one page of API response data.
 */
class ThirdPartyPage {
  var Page     : int
  var HasMore  : boolean
  var Total    : int
  var Records  : List<String>
}
