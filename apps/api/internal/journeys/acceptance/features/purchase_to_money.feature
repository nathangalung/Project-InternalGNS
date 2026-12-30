Feature: Money to a vendor follows what happens to the nota

  Background:
    Given a working order "A" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |
    And an ordered nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |

  Scenario: A DP is paid, then the vendor lowers the price below it
    When 500000 is paid for nota "N"
    And nota "N" is changed to 10 "Tali" at 40000
    Then nota "N" owes -100000
    When 50000 is paid for nota "N"
    Then it is refused because "Jumlah melebihi sisa"
    When the vendor returns 100000 for nota "N"
    And nota "N" arrives
    Then nota "N" owes 0
    And cash moved by -400000
    And the profit of "A" is Aktual 600000

  Scenario: Paid goods are sent back and the money returns before the payment can go
    When nota "N" arrives
    And 600000 is paid for nota "N"
    And nota "N" is cancelled
    Then nota "N" owes -600000
    When the vendor returns 600000 for nota "N"
    And the first payment of nota "N" is deleted
    Then it is refused because "Hapus catatan uang kembalinya dulu"
    When the newest payment of "N" is deleted
    And the first payment of nota "N" is deleted
    Then cash moved by 0

  Scenario: Paid goods moved to stock are still owed as before
    When 200000 is paid for nota "N"
    And 4 "Tali" of nota "N" move to stock
    And nota "N" arrives
    Then nota "N" owes 400000
    And stock holds 4 "Tali" worth 240000

  Scenario: A nota with a faktur changes vendor only after the faktur is cleared
    When faktur "0400-01" of 66000 is set on nota "N"
    And nota "N" moves to vendor "Murah"
    Then it is refused because "faktur"
    When the faktur of nota "N" is cleared
    And nota "N" moves to vendor "Murah"
    Then nota "N" owes 600000

  Scenario: PPN is owed to the vendor but never lowers the profit
    When nota "N" arrives
    And faktur "0400-02" of 66000 is set on nota "N"
    Then nota "N" owes 666000
    And the profit of "A" is Aktual 400000

  Scenario: A nota with a payment keeps its vendor
    When 100000 is paid for nota "N"
    And nota "N" moves to vendor "Murah"
    Then it is refused because "sudah dibayar ke vendor"

  Scenario: The faktur of a cancelled nota is claimed only on the next one
    When faktur "0400-04" of 66000 is set on nota "N"
    And nota "N" is cancelled
    And nota "N2" is ordered from "Murah":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 50000 | A     |
    And faktur "0400-05" of 55000 is set on nota "N2"
    Then Rekap Pajak counts PPN Masukan 0 for "N"
    And Rekap Pajak counts PPN Masukan 55000 for "N2"
