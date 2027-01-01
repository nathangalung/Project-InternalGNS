Feature: Profit per PO
  A PO shows an estimate until every billed product line is bought.

  Background:
    Given I act as superadmin

  Scenario: A PO from before purchase tracking stays estimated
    Given an old PO with these lines:
      | name             | kind  | qty | price | cost |
      | Laba Lama Barang | goods | 10  | 10000 | 5000 |
    When I read the profit of the PO
    Then the response status is 200
    And the profit is "Estimasi" with 0 of 1 lines covered
    And the profit reads sales "100000" cost "50000" profit "50000" margin "50.00"

  Scenario: A PO turns actual when every billed line is covered
    Given a PO with these lines:
      | name             | kind  | qty | price | cost |
      | Laba Barang Satu | goods | 10  | 10000 | 5000 |
      | Laba Barang Dua  | goods | 5   | 4000  | 2000 |
    And line 1 is received 10 at "4800" with shipping "200"
    When I read the profit of the PO
    Then the profit is "Estimasi" with 1 of 2 lines covered
    And the profit reads sales "120000" cost "58200" profit "61800" margin "51.50"
    When line 2 is received 5 at "2000" with shipping "0"
    And I read the profit of the PO
    Then the profit is "Aktual" with 2 of 2 lines covered
    And the profit reads sales "120000" cost "58200" profit "61800" margin "51.50"

  Scenario: An unbilled delivery line does not block actual profit
    Given a PO with these lines:
      | name              | kind     | qty | price | cost  |
      | Laba Barang Kirim | goods    | 2   | 50000 | 30000 |
      | Laba Ongkir Lain  | delivery | 1   | 10000 | 7000  |
    And line 1 is received 2 at "30000" with shipping "0"
    When I read the profit of the PO
    Then the profit is "Aktual" with 1 of 1 lines covered
    And the profit reads sales "100000" cost "60000" profit "40000" margin "40.00"

  Scenario: A missing PO is not found
    When I call GET "/profit/purchase-orders/999999999"
    Then the response status is 404
