Feature: Work that crosses into the new year

  Scenario: Ordered in December, delivered and paid in January
    Given a working order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    And an ordered purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 12  | 60000      | A     |
    When the year turns
    And purchase "N" arrives
    And "A" is delivered
    And the invoice of "A" is sent
    And the client pays 110000 for "A"
    And the invoice of "A" is marked paid
    And purchase "M" is ordered from "Jaya":
      | item | qty | unit price | order |
      | Tali | 1   | 60000      | stock |
    Then the quotation number of "A" is from December
    And the purchase number of "N" is from December
    And the delivery note number of "A" is from this month
    And the invoice number of "A" is from this month
    And the purchase number of "M" is from this month
    And the tax recap counts output PPN 110000 for "A"
    And last year's revenue grew by 0
    And this year's revenue grew by 1000000
    And the profit of "A" is actual 400000

  Scenario: A note numbered in December is billed in January under its number
    Given a working order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    When the delivery note of "A" is numbered
    And the year turns
    And "A" is delivered
    Then the delivery note number of "A" is from December
    And the invoice number of "A" is from December
    When the invoice of "A" is sent
    Then the tax recap counts output PPN 110000 for "A"
    And the December tax recap counts output PPN 0 for "A"
    When the invoice of "A" is cancelled
    And a replacement is issued for "A"
    Then the invoice number of "A" is from December Rev.1

  Scenario: December's bill is paid in January, then its order is called off
    Given a billed order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    When the year turns
    And the client pays 1090000 for "A" less PPh 20000
    Then the December tax recap counts output PPN 110000 for "A"
    And last year's revenue grew by 1000000
    And this year's revenue grew by 0
    When delivered PO "A" is cancelled
    Then the December tax recap counts output PPN 0 for "A"
    And last year's revenue grew by 0
    When 1090000 is returned to the client of "A"
    Then cash moved by 0

  Scenario: A December quotation is revised and accepted in January
    Given a sent order "Q" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    When the year turns
    And "Q" is revised as "R"
    And "R" is sent
    And "R" is accepted
    And work starts on "R"
    And the delivery note of "R" is numbered
    Then the quotation number of "R" is from December Rev.1
    And the delivery note number of "R" is from this month
