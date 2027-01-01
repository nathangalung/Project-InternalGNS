Feature: Stock count
  A count records the difference against the balance with a reason. A
  loss leaves at the average cost, a gain enters at the average, and a
  gain on empty stock needs a unit cost. A count made against a balance
  that moved since is refused, so the page reloads.

  Background:
    Given I act as operational
    And a goods product "Cat Besi" with opening stock of "4" at "1000"

  Scenario: Count lower values at average
    When I count "Cat Besi" at "3" expecting "4" because "Kaleng bocor"
    Then the response status is 201
    And the movement amount is "-1000.00"
    And "Cat Besi" holds "3.00" worth "3000.00"

  Scenario: Count higher on empty stock needs a unit cost
    Given a goods product "Kuas Cat"
    When I count "Kuas Cat" at "2" expecting "0" because "Ketemu di gudang"
    Then the field "unitCost" says "Isi harga per satuan karena stok sedang kosong."
    When I count "Kuas Cat" at "2" expecting "0" with unit cost "1500" because "Ketemu di gudang"
    Then the response status is 201
    And "Kuas Cat" holds "2.00" worth "3000.00"

  Scenario: Stale count is refused
    When I count "Cat Besi" at "3" expecting "5" because "Hitung ulang"
    Then the response status is 409
    And the problem code is "version_conflict"
    And "Cat Besi" holds "4.00" worth "4000.00"
