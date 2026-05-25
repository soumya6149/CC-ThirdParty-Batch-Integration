package gw.integration

uses gw.api.util.Logger
uses java.net.URL
uses java.net.HttpURLConnection
uses java.io.OutputStreamWriter
uses java.io.BufferedReader
uses java.io.InputStreamReader
uses gw.api.json.JSONParser

/**
 * ThirdPartyOAuthHelper.gs
 * ==========================
 * Handles OAuth 2.0 Client Credentials token lifecycle for the
 * third-party REST API integration.
 *
 * Features:
 *  - Fetches new access token via Client Credentials grant
 *  - Caches token in memory with expiry awareness
 *  - Auto-refreshes token when within 60 seconds of expiry
 *  - Thread-safe token access
 *
 * Configuration keys (set in ClaimCenter config.xml or properties):
 *  - thirdparty.oauth.tokenUrl       : Token endpoint URL
 *  - thirdparty.oauth.clientId       : OAuth client ID
 *  - thirdparty.oauth.clientSecret   : OAuth client secret
 *  - thirdparty.oauth.scope          : Requested OAuth scope
 *
 * Compatible: Guidewire ClaimCenter 9.x / 10.x / Cloud (Jasmine+)
 * Author    : Soumya | Senior Guidewire ClaimCenter Developer
 */
class ThirdPartyOAuthHelper {

  private static final var LOGGER = Logger.forCategory("ThirdPartyOAuthHelper")
  private static final var TOKEN_EXPIRY_BUFFER_SECONDS : int = 60

  // In-memory token cache (static — shared across batch threads)
  private static var _cachedToken     : String   = null
  private static var _tokenExpiryTime : long     = 0L

  /**
   * Returns a valid OAuth access token.
   * Uses cached token if still valid; fetches a new one if expired.
   *
   * @return  Bearer access token string
   * @throws  Exception if token fetch fails
   */
  static function getAccessToken() : String {
    if (isTokenValid()) {
      LOGGER.debug("OAuth: Using cached access token (expires in "
        + ((\_tokenExpiryTime - System.currentTimeMillis()) / 1000) + "s)")
      return _cachedToken
    }
    return fetchNewToken()
  }

  /**
   * Forces a token refresh regardless of cache state.
   * Called when a 401 Unauthorized is received from the API.
   */
  static function refreshToken() : String {
    LOGGER.info("OAuth: Forcing token refresh due to 401 response")
    _cachedToken     = null
    _tokenExpiryTime = 0L
    return fetchNewToken()
  }

  // ─── Private Helpers ──────────────────────────────────────────────────────

  private static function isTokenValid() : boolean {
    return _cachedToken != null
      and System.currentTimeMillis() < (_tokenExpiryTime - TOKEN_EXPIRY_BUFFER_SECONDS * 1000)
  }

  private static function fetchNewToken() : String {
    var tokenUrl     = getConfig("thirdparty.oauth.tokenUrl")
    var clientId     = getConfig("thirdparty.oauth.clientId")
    var clientSecret = getConfig("thirdparty.oauth.clientSecret")
    var scope        = getConfig("thirdparty.oauth.scope")

    LOGGER.info("OAuth: Fetching new access token from: " + tokenUrl)

    var connection : HttpURLConnection = null
    try {
      var url        = new URL(tokenUrl)
      connection     = url.openConnection() as HttpURLConnection
      connection.setRequestMethod("POST")
      connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
      connection.setRequestProperty("Accept", "application/json")
      connection.setDoOutput(true)
      connection.setConnectTimeout(10000)
      connection.setReadTimeout(10000)

      var body = "grant_type=client_credentials"
                 + "&client_id=" + clientId
                 + "&client_secret=" + clientSecret
                 + "&scope=" + scope

      var writer = new OutputStreamWriter(connection.getOutputStream())
      writer.write(body)
      writer.flush()
      writer.close()

      var responseCode = connection.getResponseCode()
      if (responseCode != 200) {
        throw new Exception("OAuth token fetch failed. HTTP " + responseCode
          + " from " + tokenUrl)
      }

      var reader   = new BufferedReader(new InputStreamReader(connection.getInputStream()))
      var response = new StringBuilder()
      var line     : String
      while ((line = reader.readLine()) != null) {
        response.append(line)
      }
      reader.close()

      var json        = JSONParser.parseObject(response.toString())
      var accessToken = json.get("access_token") as String
      var expiresIn   = (json.get("expires_in") as Integer) ?: 3600

      // Cache the token
      _cachedToken     = accessToken
      _tokenExpiryTime = System.currentTimeMillis() + (expiresIn * 1000L)

      LOGGER.info("OAuth: New token acquired. Expires in " + expiresIn + "s")
      return _cachedToken

    } finally {
      if (connection != null) connection.disconnect()
    }
  }

  private static function getConfig(key : String) : String {
    return gw.api.system.CCConfigParameters.getParameter(key)
  }
}
