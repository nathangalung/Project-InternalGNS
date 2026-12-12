Feature: Who reaches Kas Lain
  Superadmin and the finance roles reach Kas Lain. Finance input lists,
  adds and edits but neither deletes nor exports, and reads no history.
  The operational roles are refused at the mount.

  Background:
    Given the Kas Lain book is empty
    And these entries exist:
      | date       | direction | category | amount  | description   |
      | 2026-10-05 | Masuk     | Modal    | 1000000 | Setoran modal |
    And I pick the entry "Setoran modal"

  Scenario Outline: <role> calls <method> <route>
    Given I act as <role>
    When I call <method> "<route>"
    Then the response status is <status>

    Examples: finance input keeps the book but not its audit
      | role          | method | route                     | status |
      | finance_input | GET    | /cash-entries/            | 200    |
      | finance_input | POST   | /cash-entries/            | 201    |
      | finance_input | GET    | /cash-entries/summary     | 200    |
      | finance_input | GET    | /cash-entries/categories  | 200    |
      | finance_input | GET    | /cash-entries/{id}        | 200    |
      | finance_input | PUT    | /cash-entries/{id}        | 200    |
      | finance_input | DELETE | /cash-entries/{id}        | 403    |
      | finance_input | GET    | /cash-entries/export.xlsx | 403    |
      | finance_input | GET    | /cash-entries/{id}/history | 403   |
      | finance_input | GET    | /cash-entries/deleted     | 403    |

    Examples: the finance head and superadmin hold every right
      | role       | method | route                      | status |
      | finance    | POST   | /cash-entries/             | 201    |
      | finance    | PUT    | /cash-entries/{id}         | 200    |
      | finance    | GET    | /cash-entries/export.xlsx  | 200    |
      | finance    | GET    | /cash-entries/{id}/history | 200    |
      | finance    | GET    | /cash-entries/deleted      | 200    |
      | finance    | DELETE | /cash-entries/{id}         | 204    |
      | superadmin | GET    | /cash-entries/export.xlsx  | 200    |
      | superadmin | GET    | /cash-entries/{id}/history | 200    |
      | superadmin | GET    | /cash-entries/deleted      | 200    |
      | superadmin | DELETE | /cash-entries/{id}         | 204    |

    Examples: the operational roles never reach it
      | role              | method | route                    | status |
      | operational       | GET    | /cash-entries/           | 403    |
      | operational       | POST   | /cash-entries/           | 403    |
      | operational       | GET    | /cash-entries/summary    | 403    |
      | operational       | GET    | /cash-entries/{id}       | 403    |
      | operational       | PUT    | /cash-entries/{id}       | 403    |
      | operational       | DELETE | /cash-entries/{id}       | 403    |
      | operational_input | GET    | /cash-entries/           | 403    |
      | operational_input | POST   | /cash-entries/           | 403    |
      | operational_input | GET    | /cash-entries/categories | 403    |
      | operational_input | PUT    | /cash-entries/{id}       | 403    |
      | operational_input | DELETE | /cash-entries/{id}       | 403    |

  Scenario: A refused delete keeps the entry and logs nothing
    Given I act as finance_input
    When I delete the entry
    Then the response status is 403
    And the book holds 1 entry
    When I act as finance
    And I read the entry history
    Then the history actions are "create"

  Scenario Outline: A refused write by <role> stores nothing
    Given I act as <role>
    When I call POST "/cash-entries/"
    Then the response status is 403
    And the book holds 1 entry

    Examples:
      | role              |
      | operational       |
      | operational_input |

  Scenario: A refused edit by an operational role changes nothing
    Given I act as operational
    When I edit "amount" to "1" with the version I saw
    Then the response status is 403
    When I act as superadmin
    Then the entry stores "amount" as "1000000.00"
