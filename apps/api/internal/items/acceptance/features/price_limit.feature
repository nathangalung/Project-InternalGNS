Feature: Price limit of 6 months
  A price whose last transaction is older than 6 months is never
  recommended. The vendor is still named and the old date comes back.

  Background:
    Given an authenticated user with id 1
    And an existing item

  Scenario Outline: A vendor price counts up to 6 months back
    Given a vendor quoted the item at 125000 <age> ago
    When the user asks for the item's recommendation
    Then the recommended cost is "<price>"

    Examples:
      | age            | price     |
      | 1 day          | 125000.00 |
      | 6 months       | 125000.00 |
      | 6 months 1 day | none      |

  Scenario: An expired price names the vendor without an amount
    Given a vendor quoted the item at 125000 8 months ago
    When the user asks for the item's recommendation
    Then the recommendation names that vendor without a cost
    And the recommendation dates the expired cost
    When the user lists vendors for the item
    Then that vendor's price is flagged as expired

  Scenario: Confirming the same price makes it fresh again
    Given a vendor quoted the item at 125000 8 months ago
    When the user confirms that vendor's price of 125000
    And the user asks for the item's recommendation
    Then the recommended cost is "125000.00"
    When the user lists vendors for the item
    Then that vendor's price is not flagged as expired

  Scenario: An expired selling price is never suggested
    Given the item was sold at 150000 8 months ago
    When the user asks for the item's recommendation
    Then the recommendation has no selling price
    And the recommendation dates the expired selling price
