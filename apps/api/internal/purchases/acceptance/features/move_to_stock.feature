Feature: Move to stock
  Part of a purchase line bought for a PO can go to stock instead. On a
  received purchase the value moves with it. On an ordered purchase that part
  becomes a stock line of its own.

  Background:
    Given vendor "Toko Jaya" exists
    And a PO needs 10 "Selang Air" at cost "1000" and selling price "2000"

  Scenario: Move part of a received line to stock
    Given I record and receive purchase "PB 1" from "Toko Jaya" on "2026-12-01" with shipping "500":
      | product    | qty | price | for |
      | Selang Air | 10  | 1000  | PO  |
    When I move 4 of purchase "PB 1" line 1 to stock
    Then the response status is 200
    And purchase "PB 1" line 1 keeps 6 for the PO and 4 for stock
    And stock of "Selang Air" is 4 worth "4200"
    And the PO line of "Selang Air" has 0 ordered and 6 received at cost "6300"

  Scenario: Moving from an ordered line splits it
    Given I record purchase "PB 1" from "Toko Jaya" on "2026-12-01" with shipping "0":
      | product    | qty | price | for |
      | Selang Air | 10  | 1000  | PO  |
    When I move 3 of purchase "PB 1" line 1 to stock
    Then the response status is 200
    And purchase "PB 1" line 1 keeps 7 for the PO and 0 for stock
    And purchase "PB 1" line 2 is 3 for stock
    And stock of "Selang Air" is 0 worth "0"
    And the PO line of "Selang Air" has 7 ordered and 0 received

  Scenario: Moving more than the PO part is refused
    Given I record purchase "PB 1" from "Toko Jaya" on "2026-12-01" with shipping "0":
      | product    | qty | price | for |
      | Selang Air | 10  | 1000  | PO  |
    When I move 11 of purchase "PB 1" line 1 to stock
    Then the field "qty" is refused
