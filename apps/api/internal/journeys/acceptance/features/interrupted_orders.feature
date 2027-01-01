Feature: Interrupted orders

  Scenario: The goods come after delivery and after the client paid
    Given a billed order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    When the client pays 1110000 for "A"
    And purchase "N" is ordered from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 75000      | A     |
    Then the profit of "A" is estimated 400000
    When purchase "N" arrives
    Then the profit of "A" is actual 250000

  Scenario: The vendor is retired while its goods are on the way
    Given a working order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    And an ordered purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When the vendor "Jaya" is deactivated
    And purchase "N" arrives
    And 600000 is paid for purchase "N"
    And "A" is delivered
    Then purchase "N" owes 0

  Scenario: The vendor is retired before anything was bought
    Given a working order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    When the vendor "Jaya" is deactivated
    And purchase "N" is ordered from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    Then it is refused because "nonaktif"
    When purchase "N" is ordered from "Murah":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    Then "A" needs nothing more

  Scenario: The product is retired after the client ordered it
    Given an accepted order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    When the item "Tali" is deactivated
    And purchase "N" is ordered from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    And purchase "N" arrives
    And work starts on "A"
    And "A" is delivered
    Then the profit of "A" is actual 400000

  Scenario: The client is retired while the quotation waits
    Given a sent order "Q" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    When the client "Bahari" is deactivated
    And "Q" is accepted
    And work starts on "Q"
    Then PO "Q" is ON_PROGRESS

  Scenario: A bill stays cancelled with no replacement
    Given a billed order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    When the invoice of "A" is cancelled
    And the client pays 1110000 for "A"
    Then it is refused because "sudah dikirim dan belum lunas"
    When purchase "N" is ordered from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    Then PO "A" is DELIVERED
    And cash moved by 0

  Scenario: A purchase with a down payment changes after its vendor was retired
    Given a working order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
    And an ordered purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When 100000 is paid for purchase "N"
    And the vendor "Jaya" is deactivated
    And purchase "N" is changed to 9 "Tali" at 60000
    Then purchase "N" owes 440000
