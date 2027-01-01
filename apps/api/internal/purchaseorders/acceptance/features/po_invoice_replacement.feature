Feature: Correcting a delivered PO through the replacement invoice
  A wrong bill is cancelled and replaced. In between, Ubah PO opens so
  the replacement bills the corrected PO, while the cancelled invoice keeps
  what it was filed with. The invoice falls due by the count its PO's
  payment terms name, else after 30 days.

  Background:
    Given an authenticated user with id 1
    And the commercial domain is empty

  Scenario: The cancelled invoice keeps its reference and the replacement takes the new reference
    Given an accepted quotation with payment terms "Net 30" and client reference "REF-77"
    And the PO has reached "DELIVERED"
    And the invoice is noted as the first
    When the user cancels the PO's invoice
    And the user resends the stored lines with payment terms "Net 30" and client reference "REF-BARU"
    Then the response status is 200
    When the user issues the replacement invoice
    Then the response status is 201
    And the first invoice's client reference is "REF-77"
    And the invoice payment terms are "Net 30" and its client reference "REF-BARU"
    And the PO's invoice number ends with " Rev.1"

  Scenario Outline: The invoice falls due by its PO's payment terms
    Given an accepted quotation
    When the user resends the stored lines with payment terms "<terms>"
    Then the response status is 200
    Given the PO has reached "DELIVERED"
    Then the invoice falls due <days> days after its date

    Examples:
      | terms                 | days |
      | Net 45                | 45   |
      | NET30                 | 30   |
      | 7 days                | 7    |
      | 14 hari kerja         | 20   |
      | 10 business days      | 14   |
      | Net 365               | 365  |
      | Net 366               | 30   |
      | Net 0                 | 30   |
      | Payment in Advance    | 30   |

  Scenario: A nominal step spreads its sen by the largest remainder
    Given an accepted quotation with 3 lines at "100"
    When the user resends the stored lines with a nominal discount of "100"
    Then the response status is 200
    And the product line subtotals are "66.66, 66.67, 66.67"
    And the PO total discount is "100"
    Given the PO has reached "DELIVERED"
    When the user reads the PO by quotation
    Then the PO totals equal the invoice totals

  Scenario: An address alone keeps a free shipping line
    Given an accepted quotation
    When the user resends the stored lines shipping to "Jl. Pelabuhan Baru No. 3" at no charge
    Then the response status is 200
    And the shipping line is named "SHIPPING - Jl. Pelabuhan Baru No. 3" in unit "UNIT"
    When the user lists PO items
    Then the shipping line charges "0"

  Scenario: A cancelled PO frees its number for the client's next order
    Given an accepted quotation
    And another PO of the same client numbered "PO/KLIEN/ULANG" is cancelled
    When the user edits PO details with number "PO/KLIEN/ULANG"
    Then the response status is 204

  Scenario: A cancelled PO keeps its number and date
    Given an accepted quotation
    And the PO has reached "CANCELLED"
    When the user edits PO details with number "PO/KLIEN/BARU"
    Then the PO is refused as locked with "Nomor dan tanggal PO yang dibatalkan tidak dapat diubah."

  Scenario: A cancelled replacement reopens the PO again for a second replacement
    Given an accepted quotation
    And the PO has reached "DELIVERED"
    When the user cancels the PO's invoice
    And the user issues the replacement invoice
    Then the response status is 201
    And the PO lines are locked
    When the user cancels the PO's invoice
    Then the PO lines are open
    When the user resends the stored lines with selling price "90000"
    Then the response status is 200
    When the user issues the replacement invoice
    Then the response status is 201
    And the PO's invoice number ends with " Rev.2"
    And the PO lines are locked
    When the user lists invoice items by quotation
    Then an invoice product line has unit price "90000"
