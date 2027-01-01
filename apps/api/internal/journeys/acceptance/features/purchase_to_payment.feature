Feature: Money to a vendor follows what happens to the purchase

  Background:
    Given a working order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    And an ordered purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |

  Scenario: A DP is paid, then the vendor lowers the price below it
    When 500000 is paid for purchase "N"
    And purchase "N" is changed to 10 "Tali" at 40000
    Then purchase "N" owes -100000
    When 50000 is paid for purchase "N"
    Then it is refused because "Jumlah melebihi sisa"
    When the vendor returns 100000 for purchase "N"
    And purchase "N" arrives
    Then purchase "N" owes 0
    And cash moved by -400000
    And the profit of "A" is actual 600000

  Scenario: Paid goods are sent back and the money returns before the payment can go
    When purchase "N" arrives
    And 600000 is paid for purchase "N"
    And purchase "N" is cancelled
    Then purchase "N" owes -600000
    When the vendor returns 600000 for purchase "N"
    And the first payment of purchase "N" is deleted
    Then it is refused because "Hapus catatan uang kembalinya dulu"
    When the newest payment of "N" is deleted
    And the first payment of purchase "N" is deleted
    Then cash moved by 0

  Scenario: Paid goods moved to stock are still owed as before
    When 200000 is paid for purchase "N"
    And 4 "Tali" of purchase "N" move to stock
    And purchase "N" arrives
    Then purchase "N" owes 400000
    And stock holds 4 "Tali" worth 240000

  Scenario: A purchase with a tax invoice changes vendor only after the tax invoice is cleared
    When tax invoice "0400-01" of 66000 is set on purchase "N"
    And purchase "N" moves to vendor "Murah"
    Then it is refused because "faktur"
    When the tax invoice of purchase "N" is cleared
    And purchase "N" moves to vendor "Murah"
    Then purchase "N" owes 600000

  Scenario: PPN is owed to the vendor but never lowers the profit
    When purchase "N" arrives
    And tax invoice "0400-02" of 66000 is set on purchase "N"
    Then purchase "N" owes 666000
    And the profit of "A" is actual 400000

  Scenario: A purchase with a payment keeps its vendor
    When 100000 is paid for purchase "N"
    And purchase "N" moves to vendor "Murah"
    Then it is refused because "sudah dibayar ke vendor"

  Scenario: The tax invoice of a cancelled purchase is claimed only on the next purchase
    When tax invoice "0400-04" of 66000 is set on purchase "N"
    And purchase "N" is cancelled
    And purchase "N2" is ordered from "Murah":
      | item | qty | unit price | order |
      | Tali | 10  | 50000      | A     |
    And tax invoice "0400-05" of 55000 is set on purchase "N2"
    Then the tax recap counts input PPN 0 for "N"
    And the tax recap counts input PPN 55000 for "N2"
