Feature: Cancel a purchase
  Cancelling needs a reason. A received purchase takes back what it put in
  stock, and is refused when that stock was already used.

  Background:
    Given vendor "Toko Jaya" exists
    And a PO needs 2 "Lampu LED" at cost "1000" and selling price "2000"

  Scenario: Cancel a received purchase reverses its stock
    Given I record and receive purchase "PB 1" from "Toko Jaya" on "2026-12-01" with shipping "0":
      | product   | qty | price | for |
      | Lampu LED | 5   | 1000  | PO  |
    And stock of "Lampu LED" is 3 worth "3000"
    When I cancel purchase "PB 1" because "Barang salah kirim"
    Then the response status is 200
    And purchase "PB 1" is Dibatalkan
    And stock of "Lampu LED" is 0 worth "0"
    And the PO line of "Lampu LED" has 0 ordered and 0 received

  Scenario: Cancel is refused when its stock was used
    Given I record and receive purchase "PB 1" from "Toko Jaya" on "2026-12-01" with shipping "0":
      | product   | qty | price | for |
      | Lampu LED | 5   | 1000  | PO  |
    And 2 "Lampu LED" leave stock by a stock count
    When I cancel purchase "PB 1" because "Barang salah kirim"
    Then the response status is 409
    And the problem detail contains "kurang dari 3"
    And purchase "PB 1" is Diterima

  Scenario: A reason is required
    Given I record purchase "PB 1" from "Toko Jaya" on "2026-12-01" with shipping "0":
      | product   | qty | price | for |
      | Lampu LED | 2   | 1000  | PO  |
    When I cancel purchase "PB 1" because ""
    Then the field "reason" is refused with "Isi alasan pembatalan."
