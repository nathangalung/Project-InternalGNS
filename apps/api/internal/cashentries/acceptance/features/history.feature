Feature: Kas Lain history
  Every create, edit and delete writes a history row with the fields
  before and after. Superadmin and the finance head read it, and a
  deleted entry keeps its history.

  Background:
    Given the Kas Lain book is empty

  Scenario: Create, edit and delete each leave their before and after
    Given I act as finance_input
    And I record a Masuk entry of "2500000" on "2026-12-31" in "Pinjaman" noted "Pinjaman direktur"
    And I edit "amount" to "2750000.25" with the version I saw
    And I edit "direction" to "out" with the version I saw
    And I act as superadmin
    And I delete the entry
    When I read the entry history
    Then the history actions are "create, update, update, delete"
    And history row 1 has no before
    And history row 1 after reads:
      | entryDate   | 2026-12-31        |
      | direction   | in                |
      | category    | Pinjaman          |
      | amount      | 2500000.00        |
      | description | Pinjaman direktur |
    And history row 1 was written by finance_input
    And history row 2 before reads:
      | amount    | 2500000.00 |
      | direction | in         |
    And history row 2 after reads:
      | amount    | 2750000.25 |
      | direction | in         |
    And history row 3 before reads:
      | direction | in  |
    And history row 3 after reads:
      | direction | out        |
      | amount    | 2750000.25 |
    And history row 4 before reads:
      | entryDate   | 2026-12-31        |
      | direction   | out               |
      | category    | Pinjaman          |
      | amount      | 2750000.25        |
      | description | Pinjaman direktur |
    And history row 4 has no after
    And history row 4 was written by superadmin

  Scenario: A deleted entry is gone but keeps its history
    Given I act as finance
    And I record a Keluar entry of "125000" on "2026-10-01" in "ATK" noted "Kertas dan tinta"
    And I delete the entry
    When I read the entry
    Then the response status is 404
    When I read the entry history
    Then the history actions are "create, delete"

  Scenario Outline: <role> reads the history
    Given I act as finance_input
    And I record a Keluar entry of "50000" on "2026-10-01" in "ATK" noted "Pulpen"
    And I act as <role>
    When I read the entry history
    Then the response status is <status>

    Examples:
      | role              | status |
      | superadmin        | 200    |
      | finance           | 200    |
      | finance_input     | 403    |
      | operational       | 403    |
      | operational_input | 403    |

  Scenario: An entry that never existed has an empty history
    Given I act as finance
    And I pick an entry that does not exist
    When I read the entry history
    Then the response status is 200
    And the body is "[]"

  Scenario: The deleted list pages the newest delete first
    Given these entries exist:
      | date       | direction | category | amount | description |
      | 2026-10-01 | Keluar    | ATK      | 10000  | Satu        |
      | 2026-10-02 | Keluar    | ATK      | 20000  | Dua         |
      | 2026-10-03 | Keluar    | ATK      | 30000  | Tiga        |
      | 2026-10-04 | Keluar    | ATK      | 40000  | Empat       |
    And I act as finance
    And I delete the entries "Dua, Empat, Satu"
    When I list deleted entries with "limit=2"
    Then the deleted list shows "Satu, Empat"
    And X-Total-Count is 3
    When I list deleted entries with "limit=2&offset=2"
    Then the deleted list shows "Dua"
    And X-Total-Count is 3

  Scenario: The deleted list shows what the entry held when deleted
    Given I act as finance
    And I record a Keluar entry of "99000" on "2026-10-01" in "ATK" noted "Map plastik"
    And I edit "amount" to "99500" with the version I saw
    And I delete the entry
    When I list deleted entries with ""
    Then the deleted list shows "Map plastik"
    And the first deleted row reads amount "99500.00" by finance

  Scenario: Edits never reach the deleted list
    Given I act as finance
    And I record a Keluar entry of "99000" on "2026-10-01" in "ATK" noted "Map kertas"
    And I edit "amount" to "99500" with the version I saw
    When I list deleted entries with ""
    Then the deleted list shows ""
    And X-Total-Count is 0
