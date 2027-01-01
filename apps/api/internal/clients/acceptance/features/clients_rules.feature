Feature: Client numbers, NPWP and contact rules
  The client number, the NPWP Coretax files and the ways to reach
  a contact follow fixed rules on every create and save.

  Background:
    Given an authenticated user with id 1

  Scenario Outline: A typed client number must be 4 ASCII digits
    When the user creates a client with number "<number>"
    Then the response status is 422
    And the client number error reads "Nomor klien harus 4 digit dan belum dipakai."

    Examples:
      | number |
      | 12345  |
      | 042    |
      | 00 42  |
      | ٠٠٤٢   |
      | ０４２１   |
      | -042   |

  Scenario: The number 0000 has 4 digits and may be typed
    Given the client number "0000" is free
    When the user creates a client with number "0000"
    Then the response status is 201
    And the client number is "0000"

  Scenario Outline: A padded typed number is stored bare
    When the user creates a client with a free number padded by <padding>
    Then the response status is 201
    And the client carries the new number
    When the user saves the client with a free number padded by <padding>
    Then the response status is 200
    And the client carries the new number

    Examples:
      | padding  |
      | spaces   |
      | a tab    |
      | newlines |

  Scenario: A save with a blank number keeps the stored number
    Given an existing client
    When the user saves the client with number ""
    Then the response status is 200
    And the client carries the new number

  Scenario: A save with a bad number changes nothing
    Given an existing client
    When the user saves the client with number "12345"
    Then the response status is 422
    And the client number error reads "Nomor klien harus 4 digit dan belum dipakai."
    When the user reads the client
    Then the client carries the new number

  Scenario: A save may not take another client's number
    Given an existing client
    When the user saves the client with another client's number
    Then the response status is 422
    And the client number error reads "Nomor klien harus 4 digit dan belum dipakai."
    When the user reads the client
    Then the client carries the new number

  Scenario: A save may resend the client's own number
    Given an existing client
    When the user saves the client with its own number
    Then the response status is 200
    And the client carries the new number

  Scenario Outline: An Indonesian NPWP is stored as its 16 digits
    When the user creates a client in "<country>" with NPWP "<npwp>"
    Then the response status is 201
    And the client is stored in "<stored country>" with NPWP "<stored>"

    Examples:
      | country | npwp                  | stored country | stored           |
      | IDN     | 01.234.567.8-901.2345 | IDN            | 0123456789012345 |
      |         | 0123 4567 8901 2345   | IDN            | 0123456789012345 |
      | idn     | 0123-4567-8901-2345   | IDN            | 0123456789012345 |
      | SGP     | 201912345K            | SGP            | 201912345K       |
      | NLD     | NL123456789B01        | NLD            | NL123456789B01   |
      | SGP     | 012345678901234       | SGP            | 012345678901234  |

  Scenario Outline: An Indonesian NPWP that is not 16 digits is refused
    When the user creates a client in "<country>" with NPWP "<npwp>"
    Then the response status is 422
    And the npwp field error reads "NPWP harus 16 digit angka."

    Examples:
      | country | npwp                   |
      | IDN     | 01.234.567.8-901.234   |
      |         | 012345678901234        |
      | IDN     | 01234567890123456      |
      | IDN     | 0123456789O12345       |
      | IDN     | 0123/4567/8901/2345    |
      | IDN     | ０１２３４５６７８９０１２３４５ |

  Scenario: An NPWP of only spaces is no NPWP
    When the user creates a client in "IDN" with an NPWP of only spaces
    Then the response status is 201
    And the client is stored in "IDN" with NPWP ""
    When the user reads the client
    Then the client is stored in "IDN" with NPWP ""

  Scenario: A foreign client moving to Indonesia needs a 16 digit NPWP
    Given a client in "SGP" with NPWP "201912345K"
    When the user saves the client in "IDN" with NPWP "201912345K"
    Then the response status is 422
    And the npwp field error reads "NPWP harus 16 digit angka."
    When the user reads the client
    Then the client is stored in "SGP" with NPWP "201912345K"

  Scenario: A save without a country keeps a foreign tax id as typed
    Given a client in "SGP" with NPWP "201912345K"
    When the user saves the client in "" with NPWP "T08-SS-1234X"
    Then the response status is 200
    And the client is stored in "SGP" with NPWP "T08-SS-1234X"

  Scenario: A save without a country checks an Indonesian NPWP
    Given a client in "IDN" with NPWP "0123456789012345"
    When the user saves the client in "" with NPWP "01.234.567.8-901.234"
    Then the response status is 422
    And the npwp field error reads "NPWP harus 16 digit angka."
    When the user saves the client in "" with NPWP "0123-4567-8901-2346"
    Then the response status is 200
    And the client is stored in "IDN" with NPWP "0123456789012346"

  Scenario Outline: A contact phone is stored as typed
    Given an existing client
    When the user adds a contact with phone "<phone>"
    Then the response status is 201
    And the contact phone reads "<phone>" with dial code "+62"

    Examples:
      | phone             |
      | 081211112222      |
      | +62 812-1111-2222 |
      | (021) 555-1234    |
      | 123456789         |
      | 081234567890123   |

  Scenario Outline: A contact phone outside 9 to 15 digits is refused
    Given an existing client
    When the user adds a contact with phone "<phone>"
    Then the response status is 422
    And the phone field error reads "Nomor telepon harus 9 sampai 15 digit angka."
    When the user lists client contacts
    Then the client has no contacts

    Examples:
      | phone                 |
      | +62 812 3456 7890 123 |
      | 0812-ABCD-567         |
      | ٠٨١٢١١١١٢٢٢٢          |

  Scenario Outline: A padded contact phone is stored without its padding
    Given an existing client
    When the user adds a contact with phone "081211112222" wrapped in <padding>
    Then the response status is 201
    And the contact phone reads "081211112222" with dial code "+62"

    Examples:
      | padding  |
      | a tab    |
      | newlines |

  Scenario: Renaming an email only contact keeps its email
    Given an existing client
    And the client has a contact reachable only by email
    When the user renames the contact
    Then the response status is 200
    And the contact still has its email

  Scenario: Renaming a phone only contact without its phone is refused
    Given an existing client
    And the client has a contact reachable only by phone
    When the user renames the contact
    Then the response status is 422
    And the reach error sits on email and phone
    And the contact still has its phone

  Scenario Outline: An email of only whitespace is no way to reach
    Given an existing client
    And the client has a contact with an email and a title
    When the user clears the contact email to <blank> without a phone
    Then the response status is 422
    And the reach error sits on email and phone
    And the contact is still listed unchanged
    When the user adds a contact with an email of only <blank>
    Then the response status is 422
    And the reach error sits on email and phone

    Examples:
      | blank    |
      | spaces   |
      | a tab    |
      | newlines |

  Scenario: The same client cannot hold an email twice in another letter case
    Given an existing client
    And the client has a contact with an email and a title
    When the client adds a contact with the same email in upper case
    Then the response status is 422
    And the email field error reads "Email ini sudah dipakai narahubung lain di klien ini."

  Scenario: A contact cannot take another contact's email on save
    Given an existing client
    And the client has a contact with an email and a title
    And the client has a second contact named "Kontak Kedua"
    When the second contact takes the first contact's email
    Then the response status is 422
    And the email field error reads "Email ini sudah dipakai narahubung lain di klien ini."
    And the contact is still listed unchanged

  Scenario: Deleting the first contact makes the next contact the client's contact
    Given an existing client
    And the client has a contact with an email and a title
    And the client has a second contact named "Kontak Kedua"
    When the user reads the client
    Then the client names "Kontak ATDD" as its contact
    When the user deletes the contact
    And the user reads the client
    Then the client names "Kontak Kedua" as its contact

  Scenario: A deleted contact is not offered by the client search
    Given an existing client
    And the client has a contact with an email and a title
    When the user deletes the contact
    And the user searches clients by the seeded name
    Then the response status is 200
    And the search results contain the seeded client
    And no search hit names the deleted contact

  Scenario: A retired client leaves the search and the active list
    Given an existing client
    When the user deactivates the client
    Then the response status is 200
    When the user searches clients by the seeded name
    Then the search results do not contain the seeded client
    When the user lists clients with "isActive=true" searching the seeded name
    Then the client list lacks the seeded client
    When the user lists clients with "isActive=false" searching the seeded name
    Then the client list holds the seeded client
    When the user lists clients with "" searching the seeded name
    Then the client list holds the seeded client
