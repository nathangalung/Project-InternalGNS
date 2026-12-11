Feature: RFQ upload
  A client's request for quotation arrives as a workbook. The API reads
  its product rows, skipping category rows, and the wizard matches them
  against the catalog.

  Background:
    Given an authenticated user with id 1

  Scenario: An uploaded RFQ matches its rows against the catalog
    Given a catalog item with a fresh IMPA code
    When the user uploads an RFQ listing that item and an unknown product under a category row
    Then the response status is 200
    And the upload returns the item and the unknown product
    When the user matches the uploaded rows against the catalog
    Then the response status is 200
    And the item matches by IMPA code and the unknown product matches nothing

  Scenario: An RFQ row with an IMPA code is matched by that code only
    Given a catalog item with a fresh IMPA code
    When the user uploads an RFQ naming the item under a code no product holds and its code inside a request text
    Then the response status is 200
    When the user matches the uploaded rows against the catalog
    Then the response status is 200
    And the coded row matches nothing and the request text's code matches the item

  Scenario: An upload that is not a workbook is refused
    When the user uploads a text file named "permintaan.xlsx"
    Then the response status is 422
    And the problem detail mentions "Format berkas tidak didukung."

  Scenario: An RFQ with more product rows than one match takes is refused
    When the user uploads an RFQ with 501 product rows
    Then the response status is 422
    And the problem detail mentions "Berkas berisi 501 baris produk, padahal paling banyak 500 per unggahan."

  Scenario: A client's RFQ runs from upload to purchase order and back
    Given the client's last deal sold a stocked bearing
    When the user uploads the client's RFQ asking for that bearing its own way, another part number twice and a product nothing resembles
    And the user matches the rows for that client, adding what nothing matches
    Then the bearing takes the stocked product, flagged for the clearance it lacks and not for the group header
    And the other part number becomes one new product on one line without the group header, and the unknown request another
    When the user drafts the quotation from the matched rows as the wizard does
    Then the response status is 201
    And the bearing line starts from the client's last deal and the new products start unpriced
    And sending is refused for 3 incomplete lines
    When the user gives each new product a vendor and prices
    And the user sends the quotation
    Then the response status is 204
    When the user accepts the quotation
    Then the purchase order orders every line as offered, with its vendor and price
    And the client's next RFQ lists the same rows in another order, each takes the product offered before
