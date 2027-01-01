Feature: Work passed from role to role, and people working at once

  Background:
    Given a working order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |

  Scenario: Each role picks up where the last role stopped
    Given I am operational_input
    When purchase "N" is ordered from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    And 600000 is paid for purchase "N"
    Then it is refused because "akses"
    Given I am finance
    When tax invoice "0400-03" of 66000 is set on purchase "N"
    And 666000 is paid for purchase "N"
    Given I am operational
    When purchase "N" arrives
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

  Scenario: Orders reach for the last pieces in stock
    Given a working order "B" from "Samudra":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 5   | 60000 | 100000        | Jaya   |
    When opening stock is 5 "Tali" at 50000
    And "A" and "B" both take the last 5 "Tali" at once
    Then stock holds 0 "Tali" worth 0

  Scenario: The goods arrive as someone cancels the purchase
    Given an ordered purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When purchase "N" arrives while it is cancelled

  Scenario: The client pays as someone cancels the bill
    When "A" is delivered
    And the invoice of "A" is sent
    And the client pays 1110000 for "A" while its invoice is cancelled

  Scenario: Different vendors deliver the same need at once
    Given an ordered purchase "N1" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When purchase "N2" is ordered from "Murah":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    And purchases "N1" and "N2" arrive at once
    Then "Tali" of "A" has 10 arrived, 0 from stock, 0 on the way and 0 open
    And stock holds 10 "Tali" worth 600000

  Scenario: Every change is sent twice by a double click
    Given every change is sent twice at once
    And a working order "B" from "Samudra":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 5   | 60000 | 100000        | Jaya   |
    And an ordered purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 8   | 60000      | B     |
    When purchase "N" is on its way
    And purchase "N" arrives
    And 100000 is paid for purchase "N"
    And "B" is delivered
    And the invoice of "B" is sent
    And the client pays 55000 for "B"
    And the invoice of "B" is marked paid
    Then purchase "N" owes 380000
    And stock holds 3 "Tali" worth 180000
    And cash moved by 455000
    When delivered PO "B" is cancelled
    And 555000 is returned to the client of "B"
    Then stock holds 8 "Tali" worth 480000
    And cash moved by -100000
