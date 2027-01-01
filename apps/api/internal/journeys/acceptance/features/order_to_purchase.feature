Feature: A PO that changes while its goods are being bought

  Background:
    Given a working order "A" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |

  Scenario: The PO walks back while the purchase is on its way
    Given an ordered purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When "A" goes back to uploaded
    And purchase "N" arrives
    And work starts on "A"
    Then "Tali" of "A" has 10 arrived, 0 from stock, 0 on the way and 0 open

  Scenario: The client orders fewer after the purchase was placed
    Given an ordered purchase "N" from "Jaya" with shipping 100000:
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When purchase "N" is on its way
    And the edit of PO "A" sets the qty of "Tali" to 6
    And purchase "N" arrives
    Then "Tali" of "A" has 6 arrived, 0 from stock, 0 on the way and 0 open
    And stock holds 4 "Tali" worth 280000
    And the profit of "A" is actual 180000

  Scenario: The client orders more after everything arrived
    Given an arrived purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When the edit of PO "A" sets the qty of "Tali" to 15
    Then "A" still needs 5 "Tali"
    And the profit of "A" is estimated 600000

  Scenario: The selling price drops after the goods were bought
    Given an arrived purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When the edit of PO "A" sets the selling price of "Tali" to 55000
    And "A" is delivered
    Then the profit of "A" is actual -50000
    And the invoice of "A" totals 610500 with 610500 unpaid

  Scenario: A new cost on the PO never rewrites what was paid
    Given an arrived purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 45000      | A     |
    When the edit of PO "A" sets the cost of "Tali" to 70000
    Then the profit of "A" is actual 550000

  Scenario: A product added late is bought from another vendor
    Given an arrived purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When the edit of PO "A" adds 2 "Cat" at 80000 from "Warna"
    And purchase "N2" is ordered from "Warna":
      | item | qty | unit price | order |
      | Cat  | 2   | 50000      | A     |
    And "A" is delivered
    And purchase "N2" arrives
    Then the profit of "A" is actual 460000
    And the invoice of "A" totals 1287600 with 1287600 unpaid

  Scenario: The bought product is dropped once its goods are in stock
    Given a working order "B" from "Bahari":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 10  | 60000 | 100000        | Jaya   |
      | Cat  | goods | 5   | 20000 | 50000         | Jaya   |
    And an arrived purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Cat  | 5   | 20000      | B     |
    When the edit of PO "B" drops "Cat"
    Then it is refused because "Pindahkan ke stok"
    When 5 "Cat" of purchase "N" move to stock
    And the edit of PO "B" drops "Cat"
    Then stock holds 5 "Cat" worth 100000
    And "B" still needs 10 "Tali"

  Scenario: A cancelled order's goods, still on the way, end up at another client
    Given an ordered purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When PO "A" is cancelled
    Then it is refused because "Pindahkan semuanya ke stok"
    When 10 "Tali" of purchase "N" move to stock
    And PO "A" is cancelled
    And purchase "N" arrives
    Then stock holds 10 "Tali" worth 600000
    Given a working order "B" from "Samudra":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 8   | 60000 | 120000        | Jaya   |
    When "B" takes 8 "Tali" from stock
    Then the profit of "B" is actual 480000
    And stock holds 2 "Tali" worth 120000

  Scenario: The PO changes company after its goods were bought
    Given an arrived purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When "A" moves to client "Saudara"
    And "A" is delivered
    Then the invoice of "A" bills "Saudara"
    And the profit of "A" is actual 400000

  Scenario: A purchase for 2 POs is taken back whole
    Given a working order "B" from "Samudra":
      | item | kind  | qty | cost  | selling price | vendor |
      | Tali | goods | 5   | 60000 | 100000        | Jaya   |
    And an arrived purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
      | Tali | 5   | 60000      | B     |
      | Tali | 3   | 60000      | stock |
    When "A" is delivered
    And purchase "N" is cancelled
    Then "Tali" of "A" has 0 arrived, 0 from stock, 0 on the way and 10 open
    And "Tali" of "B" has 0 arrived, 0 from stock, 0 on the way and 5 open
    And stock holds 0 "Tali" worth 0
    And the profit of "A" is estimated 400000

  Scenario: Half is bought, half is taken, and only the bought half is cancelled
    When opening stock is 4 "Tali" at 50000
    And "A" takes 4 "Tali" from stock
    And purchase "N" is ordered from "Jaya":
      | item | qty | unit price | order |
      | Tali | 6   | 70000      | A     |
    And purchase "N" is cancelled
    Then "A" still needs 6 "Tali"
    And "Tali" of "A" has 0 arrived, 4 from stock, 0 on the way and 6 open

  Scenario: A cancelled purchase no longer holds its line
    Given an ordered purchase "N" from "Jaya":
      | item | qty | unit price | order |
      | Tali | 10  | 60000      | A     |
    When purchase "N" is cancelled
    And the edit of PO "A" adds 3 "Cat" at 80000 from "Warna"
    And the edit of PO "A" drops "Tali"
    Then "A" still needs 3 "Cat"
    And purchase "N" reads Dibatalkan
