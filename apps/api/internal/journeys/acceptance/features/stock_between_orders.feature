Feature: Stock carries goods and their cost from one order to the next

  Background:
    Given a working order "A" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    And a working order "B" from "Samudra":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 5   | 60000 | 100000 | Jaya   |

  Scenario: The surplus of one PO blocks its nota until the other gives it back
    Given an arrived nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 15  | 60000 | A     |
    When "B" takes 5 "Tali" from stock
    And nota "N" is cancelled
    Then it is refused because "Kembalikan atau sesuaikan dulu stoknya"
    When "B" returns 5 "Tali" to stock
    And nota "N" is cancelled
    Then stock holds 0 "Tali" worth 0
    And "B" still needs 5 "Tali"

  Scenario: Two surpluses at two prices reach the next order at their average
    Given an arrived nota "N1" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 12  | 60000 | A     |
    When nota "N2" is ordered from "Murah":
      | barang | qty | harga | untuk |
      | Tali   | 6   | 40000 | stok  |
    And nota "N2" arrives
    And "B" takes 5 "Tali" from stock
    Then the profit of "B" is Aktual 275000
    And stock holds 3 "Tali" worth 135000

  Scenario: The PO is cut below what it took from stock
    When stok awal is 10 "Tali" at 50000
    And "A" takes 10 "Tali" from stock
    And Ubah PO "A" sets the qty of "Tali" to 7
    Then it is refused because "tidak boleh kurang"
    When "A" returns 3 "Tali" to stock
    And Ubah PO "A" sets the qty of "Tali" to 7
    Then the profit of "A" is Aktual 350000

  Scenario: Goods lost in the warehouse cost nobody's order
    When stok awal is 10 "Tali" at 50000
    And "Tali" is counted as 5
    And "B" takes 5 "Tali" from stock
    Then the profit of "B" is Aktual 250000
    And stock holds 0 "Tali" worth 0

  Scenario: Goods given back after the last piece left return at what they cost
    When stok awal is 5 "Tali" at 50000
    And "B" takes 5 "Tali" from stock
    And nota "N" is ordered from "Mahal":
      | barang | qty | harga | untuk |
      | Tali   | 1   | 90000 | stok  |
    And nota "N" arrives
    And "B" returns 2 "Tali" to stock
    Then stock holds 3 "Tali" worth 190000
    And "B" still needs 2 "Tali"

  Scenario: A delivered PO gives goods back after its invoice was paid
    When stok awal is 10 "Tali" at 50000
    And "A" takes 10 "Tali" from stock
    And "A" is delivered
    And the invoice of "A" is sent
    And the invoice of "A" is marked paid
    And "A" returns 1 "Tali" to stock
    Then the profit of "A" is Estimasi 490000
    And the invoice of "A" totals 1110000 with 0 unpaid
