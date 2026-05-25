package gw.integration

uses gw.api.util.Logger
uses gw.api.util.DateUtil
uses gw.api.json.JSONParser

/**
 * ThirdPartyClaimMapper.gs
 * ==========================
 * Maps raw JSON payload from the third-party system to
 * ClaimCenter Claim entity fields.
 *
 * Handles:
 *  - New claim creation field mapping
 *  - Existing claim update field mapping (specific fields only)
 *  - ThirdPartyReferenceNumber custom field
 *  - Loss details, claimant info, and contact details
 *
 * Compatible: Guidewire ClaimCenter 9.x / 10.x / Cloud (Jasmine+)
 * Author    : Soumya | Senior Guidewire ClaimCenter Developer
 */
class ThirdPartyClaimMapper {

  private static final var LOGGER = Logger.forCategory("ThirdPartyClaimMapper")

  /**
   * Maps third-party JSON payload to a new Claim entity.
   * Called when no existing claim is found.
   *
   * @param payload  Raw JSON string from third-party API
   * @param claim    New Claim entity to populate
   */
  static function mapToNewClaim(payload : String, claim : Claim) {
    var json = JSONParser.parseObject(payload)
    LOGGER.debug("Mapper: Mapping new claim from payload ref="
      + json.get("referenceNumber"))

    // ── Core Claim Fields ──────────────────────────────────────────────────
    claim.ThirdPartyReferenceNumber = json.get("referenceNumber") as String
    claim.Description               = json.get("description")     as String

    // ── Loss Details ───────────────────────────────────────────────────────
    mapLossDetails(json, claim)

    // ── Claimant / Contact Info ────────────────────────────────────────────
    mapClaimantInfo(json, claim)

    // ── Loss Location ──────────────────────────────────────────────────────
    mapLossLocation(json, claim)

    LOGGER.debug("Mapper: New claim mapped successfully — "
      + "ref=" + claim.ThirdPartyReferenceNumber)
  }

  /**
   * Maps specific update fields from third-party payload to existing Claim.
   * Only updates: loss details, claimant info, contact details,
   * and ThirdPartyReferenceNumber.
   * Does NOT overwrite claim number, policy, or adjuster assignment.
   *
   * @param payload  Raw JSON string from third-party API
   * @param claim    Existing Claim entity to update
   */
  static function mapToExistingClaim(payload : String, claim : Claim) {
    var json = JSONParser.parseObject(payload)
    LOGGER.debug("Mapper: Mapping updates to existing claim="
      + claim.ClaimNumber + " ref=" + json.get("referenceNumber"))

    // Always update ThirdPartyReferenceNumber
    claim.ThirdPartyReferenceNumber = json.get("referenceNumber") as String

    // ── Update: Loss Details ───────────────────────────────────────────────
    mapLossDetails(json, claim)

    // ── Update: Claimant / Contact Info ────────────────────────────────────
    mapClaimantInfo(json, claim)

    LOGGER.debug("Mapper: Existing claim updated — " + claim.ClaimNumber)
  }

  /**
   * Extracts the claim number from the raw JSON payload.
   * Used by ThirdPartyClaimProcessor to attempt claim matching.
   */
  static function extractClaimNumber(payload : String) : String {
    var json = JSONParser.parseObject(payload)
    return json.get("claimNumber") as String
  }

  /**
   * Extracts the third-party reference number from payload.
   */
  static function extractReferenceNumber(payload : String) : String {
    var json = JSONParser.parseObject(payload)
    return json.get("referenceNumber") as String
  }

  // ─── Private Field Mappers ────────────────────────────────────────────────

  private static function mapLossDetails(json : Object, claim : Claim) {
    var lossDate = json.get("lossDate") as String
    if (lossDate != null) {
      claim.LossDate = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'")
                         .parse(lossDate)
    }

    var lossType = json.get("lossType") as String
    if (lossType != null) {
      claim.LossType = typekey.LossType.get(lossType)
    }

    var lossCause = json.get("lossCause") as String
    if (lossCause != null) {
      claim.LossCause = typekey.LossCause.get(lossCause)
    }

    var description = json.get("description") as String
    if (description != null) {
      claim.Description = description
    }
  }

  private static function mapClaimantInfo(json : Object, claim : Claim) {
    var claimantNode = json.get("claimant")
    if (claimantNode == null) return

    var claimant = JSONParser.parseObject(claimantNode.toString())

    // Find or create maincontact on the claim
    var contact = claim.MainContact
    if (contact == null) {
      contact            = new Contact()
      claim.MainContact  = contact
    }

    var firstName = claimant.get("firstName") as String
    var lastName  = claimant.get("lastName")  as String
    var phone     = claimant.get("phone")     as String
    var email     = claimant.get("email")     as String

    if (firstName != null) contact.FirstName    = firstName
    if (lastName  != null) contact.LastName     = lastName
    if (phone     != null) contact.PrimaryPhone = typekey.PhoneType.TC_HOME
    if (email     != null) contact.EmailAddress1 = email
  }

  private static function mapLossLocation(json : Object, claim : Claim) {
    var locationNode = json.get("lossLocation")
    if (locationNode == null) return

    var location = JSONParser.parseObject(locationNode.toString())
    var address  = claim.LossLocation
    if (address == null) {
      address          = new Address()
      claim.LossLocation = address
    }

    var line1    = location.get("addressLine1") as String
    var city     = location.get("city")         as String
    var state    = location.get("state")        as String
    var zip      = location.get("postalCode")   as String

    if (line1 != null) address.AddressLine1 = line1
    if (city  != null) address.City         = city
    if (state != null) address.State        = typekey.State.get(state)
    if (zip   != null) address.PostalCode   = zip
  }
}
