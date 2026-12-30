Feature: Who reaches Pembelian
  Superadmin and both operational roles write purchases. The finance
  head reads them. Finance input never sees harga beli.

  Background:
    Given vendor "Toko Jaya" exists
    And a PO needs 2 "Pipa PVC" at harga beli "1000" and harga jual "2000"
    And I record purchase "PB 1" from "Toko Jaya" on "2026-12-01" with ongkir "0":
      | product  | qty | price | for |
      | Pipa PVC | 2   | 1000  | PO  |
    And purchase "PB 1" has its nota file

  Scenario Outline: <role> calls <method> <route>
    Given I act as <role>
    When I call <method> "<route>"
    Then the response status is <status>

    Examples: the finance head reads
      | role    | method | route                   | status |
      | finance | GET    | /purchases              | 200    |
      | finance | GET    | /purchases/needs        | 200    |
      | finance | GET    | /purchases/{id}         | 200    |
      | finance | GET    | /purchases/{id}/history | 200    |
      | finance | GET    | /purchases/by-po/{po}   | 200    |
      | finance | POST   | /purchases              | 403    |
      | finance | PUT    | /purchases/{id}         | 403    |
      | finance | PATCH  | /purchases/{id}/status  | 403    |

    Examples: finance input is refused
      | role          | method | route            | status |
      | finance_input | GET    | /purchases       | 403    |
      | finance_input | GET    | /purchases/{id}  | 403    |
      | finance_input | POST   | /purchases       | 403    |

    Examples: the operational roles write
      | role              | method | route                  | status |
      | operational       | POST   | /purchases             | 201    |
      | operational_input | POST   | /purchases             | 201    |
      | operational_input | PUT    | /purchases/{id}        | 200    |
      | operational_input | PATCH  | /purchases/{id}/status | 200    |

  Scenario: A refused write changes nothing
    Given I act as finance
    When I call PATCH "/purchases/{id}/status"
    Then the response status is 403
    And purchase "PB 1" is Dipesan
