Feature: Vendor lifecycle
  Operations team must register, search and update vendors
  and inspect catalog items linked to each vendor.

  Background:
    Given an authenticated user with id 1

  Scenario: Create vendor with valid payload
    When the user creates a vendor
    Then the response status is 201
    And the response contains a vendor id

  Scenario: Reject create with empty name
    When the user creates a vendor with empty name
    Then the response status is 422

  Scenario: Read vendor detail
    Given an existing vendor
    When the user reads the vendor
    Then the response status is 200
    And the vendor name matches the seeded value

  Scenario: Update vendor name
    Given an existing vendor
    When the user updates the vendor name
    Then the response status is 200
    When the user reads the vendor
    Then the response status is 200
    And the vendor name reflects the update

  Scenario: List items for seeded vendor
    When the user lists items for vendor 1
    Then the response status is 200
    And the items list contains at least 1 row

  Scenario Outline: Whitespace-only names are rejected on create and update
    Given an existing vendor
    When the user creates a vendor named with only <blank>
    Then the response status is 422
    When the user renames the vendor to only <blank>
    Then the response status is 422
    When the user reads the vendor
    Then the vendor name matches the seeded value

    Examples:
      | blank    |
      | spaces   |
      | a tab    |
      | newlines |

  Scenario Outline: A search with LIKE wildcards matches literally
    Given a vendor named with "<wildcard>" and a decoy without it
    When the user lists vendors searching for the literal name
    Then the response status is 200
    And the vendor list holds only the vendor with the wildcard

    Examples:
      | wildcard |
      | %        |
      | _        |

  Scenario Outline: Unstorable query text returns 400
    When the user sends GET "<path>"
    Then the response status is 400

    Examples:
      | path                           |
      | /vendors/?q=cv%00maju          |
      | /vendors/?countryName=%ff%fe   |

  Scenario: Products of a missing vendor return 404
    When the user sends GET "/vendors/999999999/items"
    Then the response status is 404

  Scenario: Logo PATCH rejects a key outside the entity prefix
    Given an existing vendor
    When the user attaches a logo stored under another vendor
    Then the response status is 422

  Scenario: A vendor entered by mistake is deleted for good
    Given an existing vendor
    And the vendor offers a product
    When the user deletes the vendor permanently
    Then the response status is 204
    And no product link of the vendor is left
    When the user reads the vendor
    Then the response status is 404

  Scenario: A vendor a quotation line uses cannot be deleted
    Given an existing vendor
    And a quotation line uses the vendor
    When the user deletes the vendor permanently
    Then the response status is 409
    And the problem is "in_use" reading "Vendor ini sudah dipakai di 1 quotation. Nonaktifkan saja."
    When the user reads the vendor
    Then the response status is 200

  Scenario: The vendor product list pages past 50 with its real total
    Given a vendor offering 51 products
    When the user lists the vendor's products with "limit=50"
    Then the response status is 200
    And the page holds 50 products of 51
    When the user lists the vendor's products with "limit=50&offset=50"
    Then the response status is 200
    And the page holds 1 product of 51
    When the user lists the vendor's products with ""
    Then the response status is 200
    And the page holds 50 products of 51

  Scenario Outline: Vendor contact with a bad phone or email gets a field error
    Given an existing vendor
    When the user creates a vendor with contact <field> "<value>"
    Then the response status is 422
    And the <field> field error reads "<message>"
    When the user sets the vendor contact <field> to "<value>"
    Then the response status is 422
    And the <field> field error reads "<message>"
    When the user reads the vendor
    Then the vendor contact <field> is unchanged

    Examples:
      | field | value         | message                               |
      | phone | 8123456789012345 | Nomor telepon harus 9 sampai 15 digit angka. |
      | phone | 81234567      | Nomor telepon harus 9 sampai 15 digit angka. |
      | email | toko@maju     | Format email tidak valid.             |

  Scenario Outline: A padded contact email is stored without its padding
    Given an existing vendor
    When the user <action> with contact email wrapped in <padding>
    Then the response status is <status>
    And the vendor contact email is the bare address
    When the user reads the vendor
    Then the vendor contact email is the bare address

    Examples:
      | action             | padding  | status |
      | creates a vendor   | a tab    | 201    |
      | updates the vendor | newlines | 200    |

  Scenario Outline: An active vendor needs a phone, email, link or address
    Given an existing vendor
    When the user <action> with no way to reach it
    Then the response status is 422
    And the reach error sits on phone, email, link and address
    When the user <action> reachable only by <way>
    Then the response status is <status>
    And the vendor keeps only its <way>, trimmed

    Examples:
      | action               | way     | status |
      | creates a vendor     | phone   | 201    |
      | creates a vendor     | email   | 201    |
      | creates a vendor     | link    | 201    |
      | creates a vendor     | address | 201    |
      | activates the vendor | phone   | 200    |
      | activates the vendor | email   | 200    |
      | activates the vendor | link    | 200    |
      | activates the vendor | address | 200    |

  Scenario: Retiring a vendor needs no way to reach it
    Given an existing vendor
    When the user deactivates the vendor with no way to reach it
    Then the response status is 200
    And the vendor keeps no way to reach it
