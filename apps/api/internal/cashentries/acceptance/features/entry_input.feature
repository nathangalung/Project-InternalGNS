Feature: Kas Lain entry input
  Every entry needs a date, Masuk or Keluar, a category, an amount above
  zero and a note. Text is trimmed and the amount is kept to the sen.

  Background:
    Given the Kas Lain book is empty
    And I act as finance_input

  Scenario: A valid entry is stored with its author
    When I record a Keluar entry of "4500000" on "2026-09-15" in "Sewa Kantor" noted "Sewa September"
    Then the response status is 201
    And the entry stores "amount" as "4500000.00"
    And the entry stores "direction" as "out"
    And the entry was created by finance_input

  Scenario Outline: An amount above zero is kept to the sen
    When I post an entry with "amount" set to "<typed>"
    Then the response status is 201
    And the entry stores "amount" as "<stored>"

    Examples:
      | typed               | stored              |
      | 0.01                | 0.01                |
      | 0.005               | 0.01                |
      | 1.005               | 1.01                |
      | \x201500000\t        | 1500000.00          |
      | 200000.50           | 200000.50           |
      | 9999999999999998    | 9999999999999998.00 |

  Scenario Outline: An amount that is not above zero or not a number is refused on its field
    When I post an entry with "amount" set to "<typed>"
    Then the field "amount" is refused
    And the book holds 0 entries

    Examples:
      | typed             |
      |                   |
      | 0                 |
      | 0.00              |
      | 0.004             |
      | -5                |
      | -0.01             |
      | abc               |
      | 1.500.000         |
      | 1,5               |
      | NaN               |
      | Infinity          |
      | 10000000000000000 |
      | 9999999999999999.995 |
      | 1e300             |

  Scenario: The largest amount the column holds is accepted
    When I post an entry with "amount" set to "9999999999999999.99"
    Then the response status is 201
    And the entry stores "amount" as "9999999999999999.99"

  Scenario Outline: A Go number literal Postgres cannot read is refused on the amount field
    When I post an entry with "amount" set to "<typed>"
    Then the field "amount" is refused
    And the book holds 0 entries

    Examples:
      | typed  |
      | 0x1p4  |
      | 0x1p-2 |

  Scenario Outline: A date that is not a real day in YYYY-MM-DD is refused
    When I post an entry with "entryDate" set to "<typed>"
    Then the field "entryDate" is refused with "Tanggal wajib diisi dengan format yang benar."

    Examples:
      | typed                     |
      |                           |
      | 2026-02-29                |
      | 2026-13-01                |
      | 15-09-2026                |
      | 2026-09-15T00:00:00+07:00 |
      | 2026-9-5                  |

  Scenario Outline: A real day is stored as typed
    When I post an entry with "entryDate" set to "<typed>"
    Then the response status is 201
    And the entry stores "entryDate" as "<stored>"

    Examples:
      | typed         | stored     |
      | 2028-02-29    | 2028-02-29 |
      | \x202026-12-31\x0a| 2026-12-31 |
      | 2027-01-01    | 2027-01-01 |

  Scenario Outline: Only the in and out keys name a direction
    When I post an entry with "direction" set to "<typed>"
    Then the field "direction" is refused with "Pilih Masuk atau Keluar."

    Examples:
      | typed  |
      |        |
      | Masuk  |
      | IN     |
      | keluar |
      | \x20in   |

  Scenario Outline: A missing field is refused on that field
    When I post an entry without "<field>"
    Then the field "<field>" is refused
    And the book holds 0 entries

    Examples:
      | field       |
      | entryDate   |
      | direction   |
      | category    |
      | amount      |
      | description |

  Scenario Outline: Blank text is refused
    When I post an entry with "<field>" set to "<typed>"
    Then the field "<field>" is refused

    Examples:
      | field       | typed |
      | category    | \x20\x20     |
      | category    | \u00a0\t |
      | description | \x20       |
      | description | \x0a\u3000 |

  Scenario: The category is stored trimmed
    When I post an entry with "category" set to "  Modal Usaha  "
    Then the response status is 201
    And the entry stores "category" as "Modal Usaha"

  Scenario: A category of 60 characters is kept
    When I post an entry with "category" set to "é" repeated 60 times
    Then the response status is 201

  Scenario: A category of 61 characters is refused
    When I post an entry with "category" set to "é" repeated 61 times
    Then the field "category" is refused with "Kategori paling banyak 60 karakter."

  Scenario: A note of 500 characters is kept
    When I post an entry with "description" set to "ü" repeated 500 times
    Then the response status is 201

  Scenario: A note of 501 characters is refused
    When I post an entry with "description" set to "ü" repeated 501 times
    Then the field "description" is refused with "Keterangan paling banyak 500 karakter."
