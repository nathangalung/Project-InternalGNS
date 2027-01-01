Feature: Purchase needs
  Open POs list each billed line that still needs buying: its qty less
  what is received, taken from stock or already ordered, with the stock
  on hand.

  Background:
    Given vendor "Toko Jaya" exists
    And a PO needs 10 "Kabel NYM" at cost "1000" and selling price "2000"

  Scenario: Purchase needs count orders and stock
    Given I record purchase "PB 1" from "Toko Jaya" on "2026-12-01" with shipping "0":
      | product   | qty | price | for |
      | Kabel NYM | 4   | 1000  | PO  |
    And I record and receive purchase "PB 2" from "Toko Jaya" on "2026-12-01" with shipping "0":
      | product   | qty | price | for  |
      | Kabel NYM | 3   | 1000  | PO   |
      | Kabel NYM | 5   | 900   | stok |
    When I list what the PO of "Kabel NYM" still needs
    Then "Kabel NYM" needs 3 with 4 ordered, 3 covered and 5 in stock

  Scenario: A covered line is not listed
    Given I record and receive purchase "PB 1" from "Toko Jaya" on "2026-12-01" with shipping "0":
      | product   | qty | price | for |
      | Kabel NYM | 10  | 1000  | PO  |
    When I list what the PO of "Kabel NYM" still needs
    Then nothing is listed

  Scenario: A delivered PO asked for by name lists what is not bought yet
    Given the PO of "Kabel NYM" is delivered
    When I list what the PO of "Kabel NYM" still needs
    Then "Kabel NYM" needs 10 with 0 ordered, 0 covered and 0 in stock
