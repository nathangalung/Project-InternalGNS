Feature: Every gap the completeness gate names
  Work starts and delivery happens only on a PO whose client, vendors
  and lines are complete. An Indonesian client needs the 16 digit NPWP
  Coretax files, a foreign buyer keeps its own tax id. The vendor's
  reach is asked only of POs made after 00136. Every product line needs
  a harga jual, a vendor and a harga beli above zero, and one line needs
  a quantity. Readiness shows the same gaps without moving.

  Background:
    Given an authenticated user with id 1
    And the commercial domain is empty

  Scenario Outline: An Indonesian NPWP needs 16 digits
    Given an accepted quotation for a new client and vendor without addresses
    And every address is filled
    And the PO has reached "UPLOADED"
    And the client's NPWP is "<npwp>" in country "IDN"
    When the user tries to transition the PO to "ON_PROGRESS"
    Then the gate lists exactly these gaps:
      | klien | client_npwp | belum lengkap: <label> |

    Examples:
      | npwp              | label         |
      |                   | NPWP          |
      | 12345             | NPWP 16 digit |
      | 061234567890100   | NPWP 16 digit |
      | 06123456789010000 | NPWP 16 digit |

  Scenario Outline: A foreign buyer keeps its own tax id
    Given an accepted quotation for a new client and vendor without addresses
    And every address is filled
    And the PO has reached "UPLOADED"
    And the client's NPWP is "<npwp>" in country "<country>"
    When the user tries to transition the PO to "ON_PROGRESS"
    Then every PO transition succeeds

    Examples:
      | npwp       | country |
      | SG-998877X | SGP     |
      | 98-7654321 | USA     |

  Scenario: Work that started before the rule is not held by the vendor's reach
    Given an accepted quotation for a new client and vendor without addresses
    And the client and shipping addresses are filled
    And the PO has reached "UPLOADED"
    And the PO predates the vendor reach rule
    When the user tries to transition the PO to "ON_PROGRESS"
    Then every PO transition succeeds

  Scenario: A harga beli of zero names its line
    Given an accepted quotation for a new client and vendor without addresses
    And every address is filled
    And the PO has reached "UPLOADED"
    When the user resends the stored lines with harga beli "0"
    Then the response status is 200
    When the user tries to transition the PO to "ON_PROGRESS"
    Then the gate lists exactly these gaps:
      | baris | line_cost | harga beli belum diisi |

  Scenario: A line without a vendor names both gaps and drops the vendor check
    Given an accepted quotation for a new client and vendor without addresses
    And the client and shipping addresses are filled
    And the PO has reached "UPLOADED"
    When the user resends the stored lines without a vendor
    Then the response status is 200
    When the user tries to transition the PO to "ON_PROGRESS"
    Then the gate lists exactly these gaps:
      | baris | line_vendor,line_cost | vendor belum dipilih, harga beli belum diisi |

  Scenario: Every quantity at zero is keyed by the PO
    Given an accepted quotation for a new client and vendor without addresses
    And every address is filled
    And the PO has reached "UPLOADED"
    When the user resends the stored lines with qty "0"
    Then the response status is 200
    When the user tries to transition the PO to "ON_PROGRESS"
    Then the gate lists exactly these gaps:
      | po | lines_qty | Jumlah semua baris produk masih 0 |

  Scenario: A walked-back PO meets the gate again
    Given an accepted quotation for a new client and vendor without addresses
    And every address is filled
    And the PO has reached "ON_PROGRESS"
    When the user transitions the PO through "UPLOADED"
    And the client's NPWP is "12345" in country "IDN"
    And the user tries to transition the PO to "ON_PROGRESS"
    Then the gate lists exactly these gaps:
      | klien | client_npwp | NPWP 16 digit |

  Scenario: Delivery meets the gate again
    Given an accepted quotation for a new client and vendor without addresses
    And every address is filled
    And the PO has reached "ON_PROGRESS"
    When the client's NPWP is "12345" in country "IDN"
    And the user tries to transition the PO to "DELIVERED"
    Then the gate lists exactly these gaps:
      | klien | client_npwp | NPWP 16 digit |
    When the user reads the invoice by quotation
    Then the response status is 404

  Scenario: Readiness lists the gate's gaps without moving
    Given an accepted quotation for a new client and vendor without addresses
    And the PO has reached "UPLOADED"
    When the user reads the PO readiness
    Then the readiness lists the gaps "client_address,vendor_reach,shipping_address"
    When the user reads the PO by quotation
    Then the PO status is "UPLOADED"

  Scenario Outline: Readiness is empty where no gated move starts
    Given an accepted quotation for a new client and vendor without addresses
    And the PO has reached "<status>"
    When the user reads the PO readiness
    Then the readiness lists the gaps ""

    Examples:
      | status    |
      | PENDING   |
      | CANCELLED |

  Scenario: Readiness stays with the roles running POs
    Given an accepted quotation
    And the PO has reached "UPLOADED"
    And a signed-in "operational_input" user
    When that user reads the PO readiness
    Then the response status is 403
