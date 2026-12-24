Feature: Who reaches Stok Barang
  Superadmin and both operational roles read and write stock. The
  finance head only reads it. Finance input never sees harga beli, so
  it is refused at the mount.

  Background:
    Given I act as superadmin
    And a goods product "Peran Stok" with Stok Awal of "2" at "100"

  Scenario Outline: <role> calls <method> <route>
    Given I act as <role>
    When I call <method> "<route>"
    Then the response status is <status>

    Examples: finance reads only
      | role    | method | route                 | status |
      | finance | GET    | /stock                | 200    |
      | finance | GET    | /stock/summary        | 200    |
      | finance | GET    | /stock/{key}          | 200    |
      | finance | GET    | /stock/{key}/movements | 200   |
      | finance | POST   | /stock/opening        | 403    |
      | finance | POST   | /stock/adjustments    | 403    |
      | finance | POST   | /stock/takes          | 403    |
      | finance | POST   | /stock/returns        | 403    |

    Examples: finance input never reaches it
      | role          | method | route          | status |
      | finance_input | GET    | /stock         | 403    |
      | finance_input | GET    | /stock/{key}   | 403    |
      | finance_input | POST   | /stock/opening | 403    |

    Examples: the operational roles write
      | role              | method | route              | status |
      | operational       | GET    | /stock/{key}       | 200    |
      | operational       | POST   | /stock/adjustments | 422    |
      | operational_input | GET    | /stock             | 200    |
      | operational_input | POST   | /stock/opening     | 422    |
      | operational_input | POST   | /stock/takes       | 422    |

  Scenario: A refused write by finance stores nothing
    Given I act as finance
    And a goods product "Peran Kosong"
    When I record Stok Awal of "3" at "100" for "Peran Kosong"
    Then the response status is 403
    And "Peran Kosong" has no stock
