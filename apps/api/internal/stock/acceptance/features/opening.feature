Feature: Opening stock
  The team enters opening stock once per product and unit, before
  anything else moves that balance. Only goods hold stock.

  Background:
    Given I act as operational
    And a goods product "Tali Tambang"

  Scenario: Opening stock once per product and unit
    When I record opening stock of "10" at "2500" for "Tali Tambang"
    Then the response status is 201
    And "Tali Tambang" holds "10.00" worth "25000.00"
    When I record opening stock of "5" at "2500" for "Tali Tambang"
    Then the response status is 409
    And the problem says "sudah tercatat atau stoknya sudah bergerak"
    And "Tali Tambang" holds "10.00" worth "25000.00"

  Scenario: A service holds no stock
    Given a service product "Jasa Kalibrasi"
    When I record opening stock of "1" at "100000" for "Jasa Kalibrasi"
    Then the field "itemId" says "Stok hanya untuk produk jenis Barang."
