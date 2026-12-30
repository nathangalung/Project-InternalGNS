Feature: The Kas Lain book, its totals and filters
  The page totals Masuk, Keluar and their difference over the current
  filter. Dates are calendar days in WIB, inclusive at both ends.

  Background:
    Given the Kas Lain book is empty
    And these entries exist:
      | date       | direction | category  | amount     | description            |
      | 2026-10-31 | Keluar    | Gaji      | 3000000    | Gaji Oktober           |
      | 2026-11-01 | Masuk     | Modal     | 10000000   | Setoran modal November |
      | 2026-11-30 | Keluar    | Gaji      | 3000000.50 | Gaji November          |
      | 2026-12-01 | Keluar    | Sewa      | 1500000    | Sewa Desember          |
      | 2026-12-31 | Masuk     | Pinjaman  | 5000000    | Pinjaman akhir tahun   |
      | 2027-01-01 | Keluar    | Gaji      | 3250000    | Gaji Januari           |
    And I act as finance_input

  Scenario: The list is newest day first with the full count
    When I list entries with ""
    Then the list shows "Gaji Januari, Pinjaman akhir tahun, Sewa Desember, Gaji November, Setoran modal November, Gaji Oktober"
    And X-Total-Count is 6

  Scenario: Paging keeps the full count
    When I list entries with "limit=2&offset=2"
    Then the list shows "Sewa Desember, Gaji November"
    And X-Total-Count is 6

  Scenario Outline: A date filter is inclusive at month and year edges
    When I list entries with "<query>"
    Then the list shows "<shown>"
    And X-Total-Count is <count>

    Examples:
      | query                                 | shown                                                   | count |
      | dateFrom=2026-11-01&dateTo=2026-11-30 | Gaji November, Setoran modal November                   | 2     |
      | dateFrom=2027-01-01                   | Gaji Januari                                            | 1     |
      | dateTo=2026-12-31&dateFrom=2026-12-01 | Pinjaman akhir tahun, Sewa Desember                     | 2     |
      | dateTo=2026-10-31                     | Gaji Oktober                                            | 1     |
      | dateFrom=2026-12-31&dateTo=2026-12-31 | Pinjaman akhir tahun                                    | 1     |
      | dateFrom=2027-01-02                   |                                                         | 0     |

  Scenario Outline: An instant in a date filter reads as its WIB day
    When I list entries with "<query>"
    Then the list shows "<shown>"

    Examples:
      | query                         | shown        |
      | dateFrom=2026-12-31T17:30:00Z | Gaji Januari |
      | dateTo=2026-10-31T17:30:00Z   | Setoran modal November, Gaji Oktober |

  Scenario Outline: The totals follow the filter
    When I read the summary with "<query>"
    Then the summary reads Masuk "<in>" Keluar "<out>" selisih "<net>"

    Examples:
      | query                                 | in          | out         | net         |
      |                                       | 15000000.00 | 10750000.50 | 4249999.50  |
      | dateFrom=2026-11-01&dateTo=2026-11-30 | 10000000.00 | 3000000.50  | 6999999.50  |
      | dateFrom=2027-01-01                   | 0           | 3250000.00  | -3250000.00 |
      | direction=in                          | 15000000.00 | 0           | 15000000.00 |
      | category=Gaji                         | 0           | 9250000.50  | -9250000.50 |
      | category=%20Gaji%20                   | 0           | 9250000.50  | -9250000.50 |
      | q=pinjaman                            | 5000000.00  | 0           | 5000000.00  |
      | limit=1&offset=3                      | 15000000.00 | 10750000.50 | 4249999.50  |
      | dateFrom=2030-01-01                   | 0           | 0           | 0           |

  Scenario: A search matches percent and underscore as typed
    Given these entries exist:
      | date       | direction | category | amount | description          |
      | 2026-12-02 | Masuk     | Rabat    | 1000   | Rabat 100% supplier  |
      | 2026-12-02 | Masuk     | Rabat    | 1000   | Rabat 1000 supplier  |
      | 2026-12-02 | Masuk     | Rabat    | 1000   | kode_a               |
      | 2026-12-02 | Masuk     | Rabat    | 1000   | kodeXa               |
    When I list entries with "q=100%25"
    Then the list shows "Rabat 100% supplier"
    When I list entries with "q=e_a"
    Then the list shows "kode_a"

  Scenario: Category suggestions are the categories in use, most used first
    When I read the category suggestions
    Then the suggestions are "Gaji, Modal, Pinjaman, Sewa"
    When I post an entry with "category" set to "\x20Sewa\x20"
    And I post an entry with "category" set to "Sewa"
    And I read the category suggestions
    Then the suggestions are "Gaji, Sewa, Modal, Pinjaman"

  Scenario: A category leaves the suggestions with its last entry
    Given I act as finance
    And I pick the entry "Setoran modal November"
    When I delete the entry
    And I read the category suggestions
    Then the suggestions are "Gaji, Pinjaman, Sewa"

  Scenario: An edited category moves the suggestion
    Given I pick the entry "Sewa Desember"
    When I edit "category" to "Sewa Gudang" with the version I saw
    And I read the category suggestions
    Then the suggestions are "Gaji, Modal, Pinjaman, Sewa Gudang"

  Scenario: The export carries the filtered rows
    Given I act as finance
    When I export with "dateFrom=2026-12-01&dateTo=2026-12-31"
    Then the export rows are:
      | Tanggal    | Rekening       | Jenis  | Kategori | Keterangan           | Jumlah       | PPh Dipotong | Dicatat Oleh   |
      | 2026-12-31 | Rekening Utama | Masuk  | Pinjaman | Pinjaman akhir tahun | 5,000,000.00 |              | Kas superadmin |
      | 2026-12-01 | Rekening Utama | Keluar | Sewa     | Sewa Desember        | 1,500,000.00 |              | Kas superadmin |

  Scenario: Kas Lain never feeds the financial dashboard
    Given I act as superadmin
    And I note the dashboard figures
    When I record a Masuk entry of "900000000" on "2026-12-12" in "Modal" noted "Suntikan modal"
    And I record a Keluar entry of "250000000" on "2026-12-12" in "Pinjaman" noted "Cicilan pinjaman"
    Then the dashboard figures are unchanged
