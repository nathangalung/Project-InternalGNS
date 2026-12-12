Feature: Deleting a client for good
  A client entered by mistake goes for good only while no quotation,
  PO or invoice uses it or names one of its contacts.

  Background:
    Given an authenticated user with id 1

  Scenario Outline: A used client names every kind of document using it
    Given an existing client
    And the client is on <q> quotations, <po> POs and <inv> invoices
    When the user deletes the client permanently
    Then the response status is 409
    And the problem is "in_use" reading "<detail>"
    And the client is still there

    Examples:
      | q | po | inv | detail                                                                  |
      | 2 | 0  | 0   | Klien ini sudah dipakai di 2 quotation. Nonaktifkan saja.               |
      | 1 | 1  | 0   | Klien ini sudah dipakai di 1 quotation dan 1 PO. Nonaktifkan saja.      |
      | 3 | 1  | 1   | Klien ini sudah dipakai di 3 quotation, 1 PO dan 1 invoice. Nonaktifkan saja. |

  Scenario: A cancelled quotation still keeps the client
    Given an existing client
    And a cancelled quotation references the client
    When the user deletes the client permanently
    Then the response status is 409
    And the problem is "in_use" reading "Klien ini sudah dipakai di 1 quotation. Nonaktifkan saja."

  Scenario Outline: A contact named on another client's document keeps the client
    Given an existing client
    And the client has a contact with an email and a title
    And another client's <document> names the client's contact
    When the user deletes the client permanently
    Then the response status is 409
    And the problem is "in_use" reading "<detail>"
    And the contact is still listed unchanged

    Examples:
      | document  | detail                                                    |
      | quotation | Klien ini sudah dipakai di 1 quotation. Nonaktifkan saja. |
      | PO        | Klien ini sudah dipakai di 1 PO. Nonaktifkan saja.        |

  Scenario: A contact named on another client's invoice keeps the client
    Given an existing client
    And the client has a contact with an email and a title
    And another client's invoice names the client's contact
    When the user deletes the client permanently
    Then the response status is 409
    And the problem is "in_use" reading "Klien ini sudah dipakai di 1 invoice. Nonaktifkan saja."
    And the other client's invoice still names the contact

  Scenario: A deleted contact named on a document still keeps the client
    Given an existing client
    And the client has a contact with an email and a title
    And another client's quotation names the client's contact
    When the user deletes the contact
    Then the response status is 204
    When the user deletes the client permanently
    Then the response status is 409
    And the problem is "in_use" reading "Klien ini sudah dipakai di 1 quotation. Nonaktifkan saja."

  Scenario: An inactive unused client is deleted for good
    Given an existing client
    When the user deactivates the client
    Then the response status is 200
    When the user deletes the client permanently
    Then the response status is 204
    And the client is gone

  Scenario: An inactive client a quotation uses is still refused
    Given an existing client
    And a quotation references the client
    When the user deactivates the client
    Then the response status is 200
    When the user deletes the client permanently
    Then the response status is 409

  Scenario: Deleting a client twice finds nothing the second time
    Given an existing client
    When the user deletes the client permanently
    Then the response status is 204
    When the user deletes the client permanently
    Then the response status is 404
    When the user lists client contacts
    Then the response status is 404

  Scenario: A deleted client's number is free again
    Given an existing client
    When the user deletes the client permanently
    Then the response status is 204
    When the user creates a client with the existing client's number
    Then the response status is 201
    And the client carries the new number

  Scenario Outline: Who may delete an unused client for good
    Given an existing client
    When <role> deletes the client for good
    Then the response status is <status>
    And the client <state>

    Examples:
      | role              | status | state          |
      | superadmin        | 204    | is gone        |
      | operational       | 204    | is gone        |
      | operational_input | 204    | is gone        |
      | finance           | 204    | is gone        |
      | finance_input     | 403    | is still there |

  Scenario Outline: The finance head fixes an NPWP, finance input only reads
    Given an existing client
    When <role> sets the client NPWP to "0123.4567.8901.2345"
    Then the response status is <status>
    When <role> reads the client
    Then the response status is 200
    And the client is stored in "IDN" with NPWP "<stored>"

    Examples:
      | role          | status | stored           |
      | finance       | 200    | 0123456789012345 |
      | finance_input | 403    |                  |

  Scenario Outline: Operational input cannot probe a client's total purchase
    Given an existing client
    When <role> lists clients with "<query>"
    Then the response status is <status>

    Examples:
      | role              | query                                 | status |
      | operational_input | sortBy=totalPurchase                  | 403    |
      | operational_input | sortBy=total_purchase&sortDir=asc     | 403    |
      | operational_input | minTotal=0                            | 403    |
      | operational_input | sortBy=quotationCount                 | 200    |
      | finance_input     | sortBy=totalPurchase&minTotal=0       | 200    |

  Scenario Outline: A client read hides the total purchase from operational input
    Given an existing client
    When <role> reads the client
    Then the response status is 200
    And the body <has> "totalPurchase"

    Examples:
      | role              | has     |
      | superadmin        | carries |
      | finance_input     | carries |
      | operational_input | omits   |

  Scenario: Quotation Terakhir lists the five newest that reached the client
    Given an existing client
    And the client has quotations in order "draft, cancelled, sent, accepted, rejected, revision, sent, accepted"
    When the user lists the client's recent quotations
    Then the response status is 200
    And the recent quotations read "accepted, sent, revision, rejected, accepted"

  Scenario Outline: Quotation Terakhir hides the grand total from operational input
    Given an existing client
    And the client has quotations in order "sent"
    When <role> lists the client's recent quotations
    Then the response status is 200
    And the first quotation <has> "grandTotal"

    Examples:
      | role              | has     |
      | finance_input     | carries |
      | operational_input | omits   |

  Scenario: Quotation Terakhir of a missing client is not found
    When the user sends GET "/clients/999999999/quotations"
    Then the response status is 404

  Scenario: The client summary splits the month at WIB midnight
    Given the client summary is noted
    When a client is created 30 minutes before this WIB month began
    And a client is created 30 minutes after this WIB month began
    And the user reads client summary
    Then the summary grew by 2 clients, 1 of them new this month
