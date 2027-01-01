Feature: Profit report
  The report lists each PO's profit with totals and an export.

  Background:
    Given I act as superadmin
    And these POs exist:
      | ref      | client | date       | status      | received | shipping |
      | estimasi | Satu   | 2036-01-10 | ON_PROGRESS |          |          |
      | aktual   | Satu   | 2036-02-15 | DELIVERED   | 4800     | 200      |
      | lain     | Dua    | 2036-01-20 | PENDING     |          |          |
      | batal    | Satu   | 2036-01-12 | CANCELLED   |          |          |

  Scenario Outline: Filter by period and client
    When I read the report for "<client>" with "<query>"
    Then the response status is 200
    And the report shows "<refs>"
    And X-Total-Count is <total>

    Examples:
      | client | query                                 | refs             | total |
      | Satu   |                                       | aktual, estimasi | 2     |
      | Satu   | dateFrom=2036-02-01                   | aktual           | 1     |
      | Satu   | dateTo=2036-01-31                     | estimasi         | 1     |
      | Dua    | dateFrom=2036-01-01&dateTo=2036-01-31 | lain             | 1     |
      | Satu   | label=actual                          | aktual           | 1     |
      | Satu   | label=estimate                        | estimasi         | 1     |
      | Satu   | dateFrom=2037-01-01                   |                  | 0     |

  Scenario: Totals match the rows
    When I read the report for "Satu" with ""
    And I read the report summary for "Satu" with ""
    Then the response status is 200
    And the summary totals match the rows
    And the summary reads sales "200000.00" profit "101800.00" margin "50.90" with 1 actual and 1 estimated

  Scenario: Export carries the same rows
    When I read the report for "Satu" with ""
    And I export the report for "Satu" with ""
    Then the response status is 200
    And the export carries the same rows

  Scenario Outline: Only the heads and finance read profit
    Given I act as <role>
    When I call GET "<route>"
    Then the response status is <status>

    Examples:
      | role              | route                             | status |
      | superadmin        | /profit/report                    | 200    |
      | operational       | /profit/report/summary            | 200    |
      | finance           | /profit/report/export.xlsx        | 200    |
      | operational_input | /profit/report                    | 403    |
      | operational_input | /profit/report/summary            | 403    |
      | operational_input | /profit/report/export.xlsx        | 403    |
      | operational_input | /profit/purchase-orders/999999999 | 403    |
      | finance_input     | /profit/report                    | 403    |
      | finance_input     | /profit/purchase-orders/999999999 | 403    |
