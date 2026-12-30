Feature: Work passed from one role to the next, and two people at once

  Background:
    Given a working order "A" from "Bahari":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 10  | 60000 | 100000 | Jaya   |

  Scenario: Each role picks up where the last one stopped
    Given I am operational_input
    When nota "N" is ordered from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    And 600000 is paid for nota "N"
    Then it is refused because "akses"
    Given I am finance
    When faktur "0400-03" of 66000 is set on nota "N"
    And 666000 is paid for nota "N"
    Given I am operational
    When nota "N" arrives
    And "A" is delivered
    And the invoice of "A" is sent
    Then it is refused because "akses"
    Given I am finance
    When the invoice of "A" is sent
    Given I am finance_input
    When the client pays 1110000 for "A"
    And the newest payment of "A" is deleted
    Then it is refused because "akses"
    And cash moved by 444000

  Scenario: Two orders reach for the last pieces in stock
    Given a working order "B" from "Samudra":
      | barang | jenis | qty | beli  | jual   | vendor |
      | Tali   | goods | 5   | 60000 | 100000 | Jaya   |
    When stok awal is 5 "Tali" at 50000
    And "A" and "B" both take the last 5 "Tali" at once
    Then stock holds 0 "Tali" worth 0

  Scenario: The goods arrive as someone cancels the nota
    Given an ordered nota "N" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When nota "N" arrives while it is cancelled

  Scenario: The client pays as someone cancels the bill
    When "A" is delivered
    And the invoice of "A" is sent
    And the client pays 1110000 for "A" while its invoice is cancelled

  Scenario: Two vendors deliver the same need at once
    Given an ordered nota "N1" from "Jaya":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    When nota "N2" is ordered from "Murah":
      | barang | qty | harga | untuk |
      | Tali   | 10  | 60000 | A     |
    And notas "N1" and "N2" arrive at once
    Then "Tali" of "A" has 10 arrived, 0 from stock, 0 on the way and 0 open
    And stock holds 10 "Tali" worth 600000
