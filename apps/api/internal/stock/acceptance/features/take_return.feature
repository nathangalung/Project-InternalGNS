Feature: Take from stock
  A PO line takes goods from stock at the average cost of that moment,
  up to what the line still needs. Goods taken can go back to stock at
  the cost they were taken at.

  Background:
    Given I act as operational
    And an accepted PO needing "12" of "Baut Galvanis"
    And "Baut Galvanis" has opening stock of "20" at "1500"

  Scenario: Take from stock at average cost
    When I take "5" from stock for "Baut Galvanis"
    Then the response status is 201
    And the movement amount is "-7500.00"
    And the PO line "Baut Galvanis" has taken "5"
    And "Baut Galvanis" holds "15.00" worth "22500.00"

  Scenario: Take beyond the open need is refused
    When I take "13" from stock for "Baut Galvanis"
    Then the field "qty" says "Jumlah melebihi sisa kebutuhan baris ini (12"
    And "Baut Galvanis" holds "20.00" worth "30000.00"

  Scenario: Return goes back at the take cost
    Given I take "4" from stock for "Baut Galvanis"
    When I return "3" to stock from "Baut Galvanis"
    Then the response status is 201
    And the movement amount is "4500.00"
    And the PO line "Baut Galvanis" has taken "1"
    When I return "2" to stock from "Baut Galvanis"
    Then the field "qty" says "Jumlah melebihi yang diambil dari stok (1"
