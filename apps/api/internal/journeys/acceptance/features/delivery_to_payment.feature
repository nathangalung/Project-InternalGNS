Feature: The client's money and a bill that changes

  Background:
    Given a billed order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |

  Scenario: A wrong bill with a DP is corrected and collected again
    When the client pays 500000 for "A"
    And the invoice of "A" is cancelled
    Then it is refused because "Hapus pembayarannya dulu"
    When the newest payment of "A" is deleted
    And the invoice of "A" is cancelled
    And the edit of PO "A" sets the qty of "Tali" to 8
    And a replacement is issued for "A"
    And the invoice of "A" is sent
    And the client pays 888000 for "A"
    Then the invoice of "A" is paid now
    And cash moved by 888000

  Scenario: A paid bill goes back to sent when its last instalment is undone
    When the client pays 110000 for "A"
    And the invoice of "A" is marked paid
    And the newest payment of "A" is deleted
    Then the invoice of "A" is sent now
    And the invoice of "A" totals 1110000 with 1000000 unpaid

  Scenario: The withholding slip arrives long after the bill was settled
    When the client pays 1090000 for "A" less PPh 20000
    And withholding slip "BP-1" is filled in for "A"
    Then the invoice of "A" is paid now
    And cash moved by 1090000

  Scenario: The bill loses its PPN between versions
    When the invoice of "A" is cancelled
    And the edit of PO "A" turns PPN off
    And a replacement is issued for "A"
    Then the invoice of "A" totals 1000000 with 1000000 unpaid

  Scenario: Goods arrive while the bill is being corrected
    Given an ordered purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When the invoice of "A" is cancelled
    And the edit of PO "A" sets the qty of "Tali" to 7
    And purchase "N" arrives
    And a replacement is issued for "A"
    Then stock holds 3 "Tali" worth 180000
    And the profit of "A" is actual 280000

  Scenario: The client was renamed before the replacement
    When the client "Bahari" is renamed "PT Samudra"
    And the invoice of "A" is cancelled
    Then the invoice of "A" bills "Bahari"
    When a replacement is issued for "A"
    Then the invoice of "A" bills "Samudra"

  Scenario: A replaced bill is taxed once
    When the invoice of "A" is cancelled
    Then the tax recap counts output PPN 0 for "A"
    When the edit of PO "A" sets the selling price of "Tali" to 90000
    And a replacement is issued for "A"
    And the invoice of "A" is sent
    Then the tax recap counts output PPN 99000 for "A"

  Scenario: An account is retired between instalments
    When account "Cadangan" is opened
    And the client pays 100000 for "A" into "Cadangan"
    And account "Cadangan" is retired
    And the client pays 100000 for "A" into "Cadangan"
    Then it is refused because "Pilih rekening lain"
    When the invoice of "A" is marked paid
    Then cash moved by 1110000
