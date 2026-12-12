Feature: Vendor links, reach, retirement and deletion
  A vendor keeps a safe Link Toko, a way to reach it while active,
  and goes for good only while no quotation or PO line uses it.

  Background:
    Given an authenticated user with id 1

  Scenario Outline: Link Toko must be an http or https address with a host
    When the user creates a vendor with Link Toko "<link>"
    Then the response status is 422
    And the storeUrl field error reads "Link toko harus diawali http:// atau https://."
    Given an existing vendor
    When the user saves the vendor with Link Toko "<link>"
    Then the response status is 422
    When the user reads the vendor
    Then the vendor Link Toko is "https://toko.example/vendor"

    Examples:
      | link                                |
      | javascript:alert(1)                 |
      | javascript://toko.example/%0aalert(1) |
      | ftp://toko.example/katalog          |
      | http://                             |
      | https:///katalog                    |
      | toko.example                        |
      | //toko.example/katalog              |
      | https://toko example.com            |
      | data:text/html,hai                  |

  Scenario Outline: A web address is kept as Link Toko, trimmed
    When the user creates a vendor with Link Toko "<link>"
    Then the response status is 201
    And the vendor Link Toko is "<stored>"

    Examples:
      | link                                | stored                              |
      | http://toko.example                 | http://toko.example                 |
      | https://toko.example/jual?id=9#atas | https://toko.example/jual?id=9#atas |
      | HTTPS://Toko.Example/Katalog        | HTTPS://Toko.Example/Katalog        |
      | http://localhost:8080/toko          | http://localhost:8080/toko          |

  Scenario: A padded Link Toko is stored without its padding
    When the user creates a vendor with Link Toko "https://toko.example/pad" wrapped in a tab
    Then the response status is 201
    And the vendor Link Toko is "https://toko.example/pad"

  Scenario Outline: Link Toko is capped at 2048 characters
    When the user creates a vendor with a Link Toko <length> characters long
    Then the response status is <status>

    Examples:
      | length | status |
      | 2048   | 201    |
      | 2049   | 422    |

  Scenario: A retired vendor still refuses a bad Link Toko
    Given an existing vendor
    When the user retires the vendor with Link Toko "ftp://toko.example"
    Then the response status is 422
    And the storeUrl field error reads "Link toko harus diawali http:// atau https://."

  Scenario: A vendor created retired needs no way to reach it
    When the user creates a retired vendor with no way to reach it
    Then the response status is 201
    And the vendor keeps no way to reach it
    And the vendor is retired

  Scenario: Reviving a retired vendor needs a way to reach it
    Given an existing vendor
    When the user deactivates the vendor with no way to reach it
    Then the response status is 200
    When the user activates the vendor with no way to reach it
    Then the response status is 422
    And the reach error sits on phone, email, link and address
    When the user reads the vendor
    Then the vendor is retired

  Scenario: The narahubung is trimmed and optional
    When the user creates a vendor with narahubung "  Budi Santoso  " and phone "+62 812-1111-2222"
    Then the response status is 201
    And the vendor narahubung is "Budi Santoso" and phone "+62 812-1111-2222"
    When the user saves the vendor with narahubung "   " and phone "0812 1111 2222"
    Then the response status is 200
    And the vendor narahubung is "" and phone "0812 1111 2222"

  Scenario Outline: A vendor phone is counted in digits only
    When the user creates a vendor with contact phone "<phone>"
    Then the response status is <status>

    Examples:
      | phone                 | status |
      | 123456789             | 201    |
      | +62 812 3456 7890 12  | 201    |
      | +62 812 3456 7890 123 | 422    |
      | 0812-ABCD-567         | 422    |

  Scenario: A retired vendor leaves the active list only
    Given an existing vendor
    When the user deactivates the vendor with no way to reach it
    Then the response status is 200
    When the user lists vendors with "isActive=true" searching the seeded name
    Then the vendor list lacks the seeded vendor
    When the user lists vendors with "isActive=false" searching the seeded name
    Then the vendor list holds the seeded vendor
    When the user lists vendors with "" searching the seeded name
    Then the vendor list holds the seeded vendor

  Scenario: The product list and count leave out retired links and products
    Given an existing vendor
    And the vendor offers 1 live product, 1 retired product and 1 retired link
    When the user lists the vendor's products with ""
    Then the response status is 200
    And the page holds 1 product of 1
    When the user reads the vendor
    Then the vendor counts 1 product

  Scenario Outline: A used vendor names every document using it
    Given an existing vendor
    And the vendor is on <q> quotation lines and <po> PO lines
    When the user deletes the vendor permanently
    Then the response status is 409
    And the problem is "in_use" reading "<detail>"
    When the user reads the vendor
    Then the response status is 200

    Examples:
      | q | po | detail                                                          |
      | 0 | 1  | Vendor ini sudah dipakai di 1 PO. Nonaktifkan saja.             |
      | 2 | 1  | Vendor ini sudah dipakai di 2 quotation dan 1 PO. Nonaktifkan saja. |

  Scenario: Two lines of one quotation count it once
    Given an existing vendor
    And one quotation uses the vendor on 2 lines
    When the user deletes the vendor permanently
    Then the response status is 409
    And the problem is "in_use" reading "Vendor ini sudah dipakai di 1 quotation. Nonaktifkan saja."

  Scenario: A retired link a quotation used still keeps the vendor
    Given an existing vendor
    And a quotation line uses the vendor
    And the vendor's links are retired
    When the user deletes the vendor permanently
    Then the response status is 409

  Scenario: Deleting a vendor keeps the products it offered
    Given an existing vendor
    And the vendor offers a product
    When the user deactivates the vendor with no way to reach it
    And the user deletes the vendor permanently
    Then the response status is 204
    And no product link of the vendor is left
    And the product the vendor offered is still in the catalog
    When the user deletes the vendor permanently
    Then the response status is 404

  Scenario Outline: Who may delete an unused vendor for good
    Given an existing vendor
    When <role> deletes the vendor for good
    Then the response status is <status>
    And the vendor <state>

    Examples:
      | role              | status | state          |
      | superadmin        | 204    | is gone        |
      | operational       | 204    | is gone        |
      | operational_input | 204    | is gone        |
      | finance           | 403    | is still there |
      | finance_input     | 403    | is still there |

  Scenario Outline: Finance roles only read vendors
    Given an existing vendor
    When <role> creates a vendor
    Then the response status is 403
    When <role> reads the vendor
    Then the response status is 200

    Examples:
      | role          |
      | finance       |
      | finance_input |

  Scenario Outline: Finance input cannot probe a vendor's purchase total
    Given an existing vendor
    When <role> lists vendors with "<query>"
    Then the response status is <status>

    Examples:
      | role          | query                              | status |
      | finance_input | sortBy=totalPurchase               | 403    |
      | finance_input | sortBy=total_purchase&sortDir=asc  | 403    |
      | finance_input | minTotal=0                         | 403    |
      | finance_input | sortBy=name                        | 200    |
      | finance       | sortBy=totalPurchase&minTotal=0    | 200    |

  Scenario Outline: Finance input sees no harga beli on a vendor
    Given an existing vendor
    And the vendor offers a product
    When <role> reads the vendor
    Then the body <has> "totalPurchase"
    When <role> lists the vendor's products
    Then the response status is 200
    And the first product <has> "costPrice"

    Examples:
      | role              | has     |
      | operational_input | carries |
      | finance           | carries |
      | finance_input     | omits   |

  Scenario: Quotation Terakhir lists only quotations that reached a client
    Given an existing vendor
    And the vendor is quoted in order "draft, sent, cancelled, accepted, rejected"
    When the user lists the vendor's recent quotations
    Then the response status is 200
    And the recent quotations read "rejected, accepted, sent"

  Scenario: Quotation Terakhir of a missing vendor is not found
    When the user sends GET "/vendors/999999999/quotations"
    Then the response status is 404
