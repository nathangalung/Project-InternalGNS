Feature: What a quotation went through reaches its PO

  Scenario: The client accepts Rev.1 after Rev.2 was withdrawn
    Given a sent order "Q" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    When "Q" is revised as "Rev.1"
    And "Rev.1" is sent
    And "Rev.1" is revised as "Rev.2"
    And quotation "Rev.2" is cancelled
    And "Rev.1" is accepted
    Then quotation "Q" is revision
    And "Rev.1" still needs 10 "Tali"

  Scenario: A line taken off the offer is never bought
    Given a draft order "Q" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
      | Cat  | goods | 5   | 20000 | 50000         | Jaya   |
    When "Cat" of "Q" is not offered
    And "Q" is sent
    And "Q" is accepted
    And purchase "N" is ordered from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | Q     |
    Then "Q" needs nothing more

  Scenario: A draft moved to a sister company is billed to the sister
    Given a draft order "Q" from "Induk":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    When "Q" moves to client "Saudara"
    And "Q" is sent
    And "Q" is accepted
    And work starts on "Q"
    And "Q" is delivered
    Then the invoice of "Q" bills "Saudara"

  Scenario: A product renamed while the client decides keeps its old name on the PO
    Given a sent order "Q" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    When the item "Tali" is renamed "Tambang"
    And "Q" is accepted
    Then "Tali" of "Q" is still named "Tali"

  Scenario: Quotations of the same product share a delivery from the vendor
    Given a sent order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    And a sent order "B" from "Samudra":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 4   | 60000 | 90000         | Jaya   |
    When "A" is accepted
    And "B" is accepted
    And purchase "N" is ordered from "Jaya" with shipping 160000:
      | item | qty | unit price | order |
      | Tali | 10  | 50000      | A     |
      | Tali | 6   | 50000      | B     |
    And purchase "N" arrives
    Then the profit of "A" is actual 400000
    And the profit of "B" is actual 120000
    And stock holds 2 "Tali" worth 120000

  Scenario: The shipping of a goods PO is billed by an order of its own
    Given an accepted order "A" from "Bahari" with shipping 200000:
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    And an accepted order "Kirim" from "Bahari":
      | item | kind     | qty | cost   | selling price | vendor |
      | Truk | delivery | 1   | 150000 | 200000        | Angkut |
    When purchase "N" is ordered from "Angkut":
      | item | qty | unit price | order |
      | Truk | 1   | 120000     | Kirim |
    And purchase "N" arrives
    And work starts on "A"
    And work starts on "Kirim"
    And "A" is delivered
    And "Kirim" is delivered
    Then the invoice of "A" totals 1110000 with 1110000 unpaid
    And the invoice of "Kirim" totals 222000 with 222000 unpaid
    And the profit of "Kirim" is actual 80000

  Scenario: An RFQ passes through every desk before the client sees a price
    Given I am operational_input
    When the RFQ of "Bahari" for 10 "Tali" is drafted as "Q"
    And "Tali" of "Q" costs 60000 from "Jaya"
    And "Q" is sent
    Then it is refused because "akses"
    Given I am superadmin
    When "Q" is sent
    Then it is refused because "belum lengkap"
    Given I am operational
    When "Tali" of "Q" sells at 100000
    And "Q" is sent
    Then it is refused because "akses"
    Given I am superadmin
    When "Q" is sent
    Then it is refused because "belum dicek"
    Given I am operational_input
    When "Tali" of "Q" is checked
    Given I am superadmin
    When "Q" is sent
    And "Q" is accepted
    Given I am operational
    When work starts on "Q"
    Given I am operational_input
    Then "Q" still needs 10 "Tali"
