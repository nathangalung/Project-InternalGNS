Feature: Matching RFQ rows to the catalog
  The RFQ import and Salin ke Offer send rows to match-rows. A row takes
  its past offer first, then the product holding its exact IMPA code,
  and only a row without a code is matched by name.

  Background:
    Given an authenticated user with id 1

  Scenario Outline: Every typed form of a held IMPA code finds its product
    Given the catalog holds "Kunci Ring Pas {T}" with IMPA code "{C1}"
    When the user matches the row "Permintaan Lain {T}" with IMPA code "<typed>"
    Then the response status is 200
    And row 1 takes "Kunci Ring Pas {T}"
    And row 1 comes from IMPA_EXACT
    And row 1 requests code "{C1}" for "Permintaan Lain {T}"

    Examples:
      | typed         |
      | {C1}          |
      |  {C1}         |
      | IMPA {C1}     |
      | IMPA{C1}      |
      | impa {C1}     |
      | ({C1})        |
      | (IMPA {C1})   |
      | IMPA: {C1}    |
      | IMPA#{C1}     |
      | {C1/spaced}   |

  Scenario Outline: A blank or dash code is no code, so the name decides
    Given the catalog holds "Selang Pemadam Kanvas {T}" with IMPA code "{C1}"
    When the user matches the row "Selang Pemadam Kanvas {T}" with IMPA code "<typed>"
    Then the response status is 200
    And row 1 takes "Selang Pemadam Kanvas {T}"
    And row 1 comes from CATALOG_SIMILAR
    And row 1 requests code "" for "Selang Pemadam Kanvas {T}"

    Examples:
      | typed |
      |       |
      | -     |
      | --    |

  Scenario Outline: A code that is not six digits refuses the whole import
    Given the import auto-creates
    When the user matches these rows:
      | impaCode | name                   |
      |          | Produk Pertama {T}     |
      | <typed>  | Produk Kedua {T}       |
    Then the response status is 422
    And the problem field "rows[1].impaCode" says "Baris 2. Kode IMPA harus 6 digit angka, misalnya 190105. Kosongkan bila tidak ada."
    And no product names "{T}"

    Examples:
      | typed         |
      | 19010         |
      | 1901055       |
      | 190105A       |
      | IMPACT        |
      | N/A           |
      | 190105 190106 |

  Scenario: Every bad code is named by its own row
    When the user matches these rows:
      | impaCode | name             |
      | 12345    | Produk Satu {T}  |
      | {C1}     | Produk Dua {T}   |
      | ABCDEF   | Produk Tiga {T}  |
    Then the response status is 422
    And the problem field "rows[0].impaCode" says "Baris 1. Kode IMPA harus 6 digit angka, misalnya 190105. Kosongkan bila tidak ada."
    And the problem field "rows[2].impaCode" says "Baris 3. Kode IMPA harus 6 digit angka, misalnya 190105. Kosongkan bila tidak ada."

  Scenario: A coded row takes the code holder, never the product its name names
    Given the catalog holds "Kunci Shock Set {T} 17" with IMPA code "{C1}"
    And the catalog holds "Obeng Ketok Plus {T} 8 INCH"
    When the user matches the row "Obeng Ketok Plus {T} 8 INCH" with IMPA code "{C1}"
    Then row 1 takes "Kunci Shock Set {T} 17"
    And row 1 comes from IMPA_EXACT

  Scenario: A code holder beats the past offer for the same request
    Given the catalog holds "Lampu Sorot Kapal {T}" with IMPA code "{C1}"
    And the catalog holds "Produk Lama Pilihan {T}"
    And client A had a sent quotation offering "Produk Lama Pilihan {T}" for "Lampu Sorot {T} Dek"
    When the user matches the row "Lampu Sorot {T} Dek" with IMPA code "{C1}"
    Then row 1 takes "Lampu Sorot Kapal {T}"
    And row 1 comes from IMPA_EXACT

  Scenario: A code nobody holds still takes the past offer of a codeless product
    Given the catalog holds "Produk Lama Pilihan {T}"
    And client A had a sent quotation offering "Produk Lama Pilihan {T}" for "Lampu Sorot {T} Dek"
    When the user matches the row "Lampu Sorot {T} Dek" with IMPA code "{C2}"
    Then row 1 takes "Produk Lama Pilihan {T}"
    And row 1 comes from HISTORY

  Scenario: A past request filed under another code is not this row's history
    Given the catalog holds "Produk Lama Pilihan {T}"
    And client A had a sent quotation offering "Produk Lama Pilihan {T}" for "Lampu Sorot {T} Dek" with request code "{C3}"
    When the user matches the row "Lampu Sorot {T} Dek" with IMPA code "{C2}"
    Then row 1 takes no product

  Scenario: A coded row nobody holds is never matched by name
    Given the catalog holds "Ember Plastik Hitam {T}"
    When the user matches the row "Ember Plastik Hitam {T}" with IMPA code "{C1}"
    Then row 1 takes no product
    And row 1 asks to create "Ember Plastik Hitam {T}"

  Scenario: A deactivated code holder frees the code for a new product
    Given the catalog holds "Ember Plastik Hitam {T}" with IMPA code "{C1}"
    And the catalog product "Ember Plastik Hitam {T}" is deactivated
    And the import auto-creates
    When the user matches the row "Ember Hitam {T}" with IMPA code "{C1}"
    Then row 1 is a new product
    And row 1 takes a product holding code "{C1}"

  Scenario Outline: The same request text in another case, spacing or closing mark takes its past offer
    Given the catalog holds "Produk Riwayat Tetap {T}"
    And client A had a sent quotation offering "Produk Riwayat Tetap {T}" for "Tali Tambat Nilon {T} 24 MM"
    When the user matches the row "<asked>"
    Then row 1 takes "Produk Riwayat Tetap {T}"
    And row 1 comes from HISTORY
    And row 1 is not marked for review

    Examples:
      | asked                                  |
      | Tali Tambat Nilon {T} 24 MM            |
      | tali tambat nilon {t} 24 mm            |
      |    TALI   TAMBAT NILON {T}   24 MM     |
      | Tali Tambat Nilon\n{T} 24 MM           |
      | Tali Tambat Nilon {T} 24 MM.           |
      | Tali Tambat Nilon {T} 24 MM,           |
      | Tali Tambat Nilon {T} 24 MM :          |

  Scenario Outline: Past offers rank this client first, then accepted, then newest
    Given the catalog holds "Penawaran Klien A {T}"
    And the catalog holds "Penawaran Klien B {T}"
    And client A had a <a> quotation offering "Penawaran Klien A {T}" for "Sarung Tangan Las {T}"
    And client B had a <b> quotation offering "Penawaran Klien B {T}" for "Sarung Tangan Las {T}"
    And the import is for client <importer>
    When the user matches the row "Sarung Tangan Las {T}"
    Then row 1 takes "Penawaran Klien <wins> {T}"
    And row 1 comes from HISTORY

    Examples:
      | a        | b        | importer | wins |
      | sent     | sent     | A        | A    |
      | sent     | sent     | B        | B    |
      | sent     | accepted | A        | A    |
      | accepted | sent     | B        | B    |

  Scenario Outline: Without a client the accepted, then newest, past offer wins
    Given the catalog holds "Penawaran Klien A {T}"
    And the catalog holds "Penawaran Klien B {T}"
    And client A had a <a> quotation offering "Penawaran Klien A {T}" for "Sarung Tangan Las {T}"
    And client B had a <b> quotation offering "Penawaran Klien B {T}" for "Sarung Tangan Las {T}"
    When the user matches the row "Sarung Tangan Las {T}"
    Then row 1 takes "Penawaran Klien <wins> {T}"

    Examples:
      | a        | b    | wins |
      | sent     | sent | B    |
      | accepted | sent | A    |
      | sent     | draft | A   |

  Scenario: A draft line counts as history only once it names a vendor
    Given the catalog holds "Draf Tanpa Vendor {T}"
    And the catalog holds "Draf Dengan Vendor {T}"
    And client A had a draft quotation offering "Draf Tanpa Vendor {T}" for "Kaos Kaki Kerja {T}" with no vendor yet
    And client A had a draft quotation offering "Draf Dengan Vendor {T}" for "Helm Proyek Kuning {T}"
    When the user matches these rows:
      | name                  |
      | Kaos Kaki Kerja {T}   |
      | Helm Proyek Kuning {T} |
    Then row 1 takes no product
    And row 2 takes "Draf Dengan Vendor {T}"
    And row 2 comes from HISTORY

  Scenario: A line marked Tidak Ditawarkan is never history
    Given the catalog holds "Tidak Pernah Ditawarkan {T}"
    And client A had a sent quotation marking "Tidak Pernah Ditawarkan {T}" Tidak Ditawarkan for "Kompas Magnetik {T}"
    When the user matches the row "Kompas Magnetik {T}"
    Then row 1 takes no product

  Scenario: A past offer of a deactivated product is skipped
    Given the catalog holds "Produk Pensiun {T}"
    And client A had a sent quotation offering "Produk Pensiun {T}" for "Kompas Magnetik {T}"
    And the catalog product "Produk Pensiun {T}" is deactivated
    When the user matches the row "Kompas Magnetik {T}"
    Then row 1 takes no product

  Scenario Outline: Near history needs the client and the same numbers
    Given the catalog holds "Produk Riwayat Dekat {T}"
    And client A had a sent quotation offering "Produk Riwayat Dekat {T}" for "<filed>"
    And the import is for client <importer>
    When the user matches the row "<asked>"
    Then row 1 <outcome>

    Examples:
      | filed                                 | importer | asked                                         | outcome                          |
      | Kabel Listrik Serabut {T} 2 X 25 MM   | A        | Kabel Listrik Serabut {T} 2 X 25 MM Hitam     | takes "Produk Riwayat Dekat {T}" |
      | Kabel Listrik Serabut {T} 2 X 25 MM   | A        | Kabel Listrik Serabutt {T} 2 X 25 MM          | takes "Produk Riwayat Dekat {T}" |
      | Kabel Listrik Serabut {T} 2 X 25 MM   | A        | Kabel Listrik Serabut {T} 2 X 35 MM Hitam     | takes no product                 |
      | Kabel Listrik Serabut {T} 2 X 25 MM   | A        | Kabel Listrik Serabut {T} 2 X 25 MM 100 Meter | takes no product                 |
      | Kabel Listrik Serabut {T} 2 X 25 MM   | B        | Kabel Listrik Serabut {T} 2 X 25 MM Hitam     | takes no product                 |
      | Kabel Serabut {T} 25 X 25 MM          | A        | Kabel Serabut {T} 25 X 25 MM Hitam            | takes "Produk Riwayat Dekat {T}" |
      | Kabel Serabut {T} 120 X 25 MM         | A        | Kabel Serabut {T} 120 X 25 MM Hitam           | takes "Produk Riwayat Dekat {T}" |

  Scenario: A near past offer is marked for review
    Given the catalog holds "Produk Riwayat Dekat {T}"
    And client A had a sent quotation offering "Produk Riwayat Dekat {T}" for "Kabel Listrik Serabut {T} 2 X 25 MM"
    And the import is for client A
    When the user matches the row "Kabel Listrik Serabut {T} 2 X 25 MM Hitam"
    Then row 1 comes from HISTORY
    And row 1 review says "Teks request sedikit berbeda dari quotation sebelumnya."

  Scenario: Near history is never read without the client
    Given the catalog holds "Produk Riwayat Dekat {T}"
    And client A had a sent quotation offering "Produk Riwayat Dekat {T}" for "Kabel Listrik Serabut {T} 2 X 25 MM"
    When the user matches the row "Kabel Listrik Serabut {T} 2 X 25 MM Hitam"
    Then row 1 takes no product

  Scenario Outline: A product breaking a number or variant rule is never offered
    Given the catalog holds "<product>"
    When the user matches these rows:
      | name      |
      | <asked>   |
      | <control> |
    Then row 1 does not take "<product>"
    And row 2 takes "<product>"

    Examples:
      | product                            | asked                               | control                            |
      | BALL BEARING {T} 6204 ZZ           | BALL BEARING {T} 6205ZZ             | BALL BEARING {T} 6204ZZ            |
      | BALL BEARING {T}                   | BALL BEARING {T} 6205ZZ             | BALL BEARING {T}                   |
      | BALL BEARING {T} 6205 2RS          | BALL BEARING {T} 6205 ZZ            | BALL BEARING {T} 6205-2RS          |
      | BALL BEARING {T} 6205 ZZ           | BALL BEARING {T} 6205 2RS           | BALL BEARING {T} 6205ZZ            |
      | BALL BEARING {T} 6311 C3           | BALL BEARING {T} 6311C4             | BALL BEARING {T} 6311C3            |
      | BALL BEARING {T} 6205 ZZ C3        | BALL BEARING {T} 6205ZZ TANPA C3    | BALL BEARING {T} 6205ZZ C3         |
      | BALL BEARING {T} 6205 ZZ TANPA C3  | BALL BEARING {T} 6205ZZ C3          | BALL BEARING {T} 6205ZZ            |
      | BALL BEARING {T} 6205 ZZ           | BALL BEARING {T} 6205ZZ W/O ZZ      | BALL BEARING {T} 6205 ZZ           |
      | SHACKLE GALVANIZED {T} P-46        | SHACKLE GALVANIZED {T} P-9          | SHACKLE GALVANIZED {T} P46         |
      | PIPE ELBOW {T} 2 IN                | PIPA SIKU {T} 2 1/2 INCH            | PIPA SIKU {T} 2"                   |
      | PIPE ELBOW {T} 2 1/2 IN            | PIPA SIKU {T} 2"                    | PIPA SIKU {T} 2-1/2"               |
      | PIPE ELBOW {T} 1/2 IN              | PIPA SIKU {T} 3/4"                  | PIPA SIKU {T} ½"                   |
      | LAMP LED {T} 100W                  | LAMPU LED {T} 60W                   | LAMPU LED {T} 100 WATT             |
      | LAMP LED {T} 60 WATT               | LAMPU LED {T} 100W                  | LAMPU LED {T} 60W                  |
      | CHAIN BLOCK {T} 1 TON X 2 METER    | CHAIN BLOCK {T} 2 TON X 1 METER     | CHAIN BLOCK {T} 1 T X 2 M          |
      | HAND GLOVES {T} WHITE              | HAND GLOVES {T} MERAH               | HAND GLOVES {T} PUTIH              |
      | HEX BOLT {T} M12 GALVANIZED        | BAUT HEX {T} M12 STAINLESS          | BAUT HEX {T} M12 GALVANIZED        |
      | HEX BOLT {T} M12 BRASS             | BAUT HEX {T} M12 SUS                | HEX BOLT {T} M12 KUNINGAN          |
      | DOOR HINGE {T} LEFT                | DOOR HINGE {T} RIGHT                | DOOR HINGE {T} LEFT                |
      | CIRCLIP {T} 20 INTERNAL            | CIRCLIP {T} 20 EXTERNAL             | CIRCLIP {T} 20 INTERNAL            |
      | SCREWDRIVER {T} PHILLIPS 6 IN      | OBENG {T} (-) 6 INCH                | OBENG {T} (+) 6 INCH               |
      | HOSE COUPLING {T} MALE 1 IN        | HOSE COUPLING {T} FEMALE 1"         | HOSE COUPLING {T} MALE 1"          |
      | REGULATOR {T} OXYGEN               | REGULATOR {T} ACETYLENE             | REGULATOR {T} OXYGEN               |
      | SAFETY SHOES {T} SIZE LARGE        | SEPATU SAFETY {T} SIZE SMALL        | SEPATU SAFETY {T} LARGE            |
      | MCB {T} 1P C3A                     | MCB {T} 1P C4A                      | MCB {T} 1P C3A                     |
      | LAMPU SOROT {T} 110V               | LAMPU SOROT {T} 220-240V            | LAMPU SOROT {T} 110 VOLT           |
      | TARPAULIN {T} 4 X 6 M              | TARPAULIN {T} 10 X 5 M              | TARPAULIN {T} 4X6M                 |
      | BALL BEARING {T} 6205 CN           | BALL BEARING {T} 6205 C3            | BALL BEARING {T} 6205 CN           |
      | KUNCI RING {T} 17 MM               | KUNCI RING {T} 19 MM                | KUNCI RING {T} 17MM                |

  Scenario Outline: A brand never rejects an equivalent product
    Given the catalog holds "<product>"
    When the user matches the row "<asked>"
    Then row 1 takes "<product>"
    And row 1 is marked for review

    Examples:
      | product                          | asked                                  |
      | BALL BEARING {T} 6205 ZZ NSK     | BALL BEARING {T} 6205ZZ SKF            |
      | BALL BEARING {T} 6205 ZZ         | BALL BEARING {T} 6205ZZ KOYO JAPAN     |
      | BALL BEARING {T} 6205 ZZ FAG     | BALL BEARING {T} 6205ZZ TIMKEN ORIGINAL |

  Scenario: An offer lacking the asked brand says so in its review
    Given the catalog holds "BALL BEARING {T} 6205 ZZ NSK"
    When the user matches the row "BALL BEARING {T} 6205ZZ SKF"
    Then row 1 review says "Merek SKF di request tidak ada di nama offer."

  Scenario Outline: The asked brand ranks first
    Given the catalog holds "BALL BEARING {T} 6205 ZZ <other>"
    And the catalog holds "BEARING DEEP GROOVE {T} 6205 ZZ <asked>"
    When the user matches the row "BALL BEARING {T} 6205ZZ <asked>"
    Then row 1 takes "BEARING DEEP GROOVE {T} 6205 ZZ <asked>"

    Examples:
      | asked  | other |
      | SKF    | NSK   |
      | NTN    | KOYO  |
      | NACHI  | FAG   |

  Scenario Outline: A brand alone matches only a product whose every word the row holds
    Given the catalog holds "<product>"
    When the user matches the row "<asked>"
    Then row 1 <outcome>

    Examples:
      | product              | asked                           | outcome                          |
      | KRISBOW              | GERINDA TANGAN KRISBOW          | takes "KRISBOW"                  |
      | KRISBOW BOX          | GERINDA TANGAN KRISBOW          | does not take "KRISBOW BOX"      |
      | MAKITA ORIGINAL      | BOR LISTRIK MAKITA ORIGINAL     | takes "MAKITA ORIGINAL"          |

  Scenario: Ties go to the product a vendor sells
    Given the catalog holds "KUAS CAT {T} 3 INCH"
    And the catalog holds "KUAS CAT {T} 3 INCH" sold by a vendor
    When the user matches the row "KUAS CAT {T} 3 INCH"
    Then row 1 takes "KUAS CAT {T} 3 INCH"

  Scenario Outline: A minimum score outside zero to one is refused
    Given the import asks a minimum score of <score>
    When the user matches the row "Apa Saja {T}"
    Then the response status is 422
    And the problem field "minScore" says "Skor minimal harus di atas 0 dan paling tinggi 1."

    Examples:
      | score |
      | 0     |
      | -0.5  |
      | 1.01  |
      | 1.5   |

  Scenario: A minimum score of one keeps only the exact name
    Given the catalog holds "Majun Kain Perca {T}"
    And the import asks a minimum score of 1
    And the import auto-creates
    When the user matches these rows:
      | name                          |
      | majun kain perca {T}          |
      | Majun Kain Perca {T} Putih    |
    Then the response status is 200
    And row 1 takes "Majun Kain Perca {T}"
    And row 2 is a new product

  Scenario: An empty import answers no rows
    When the user matches these rows:
      | name |
    Then the response status is 200
    And the match answers 0 rows in order

  Scenario Outline: One import holds at most 500 rows
    When the user matches <n> blank rows
    Then the response status is <status>

    Examples:
      | n   | status |
      | 1   | 200    |
      | 500 | 200    |
      | 501 | 422    |

  Scenario: Five hundred rows come back in their own order
    When the user matches 500 blank rows
    Then the match answers 500 rows in order

  Scenario: Rows sharing a code make one product named by the first
    Given the import auto-creates
    When the user matches these rows:
      | impaCode    | name                  |
      | {C1}        | Tali Buang {T}        |
      | IMPA {C1}   | Heaving Line {T}      |
    Then row 1 is a new product
    And rows 1 and 2 take the same product
    And row 2 takes a product named "Tali Buang {T}"
    And row 2 takes a product holding code "{C1}"

  Scenario: Rows sharing a text in another case or spacing make one product
    Given the import auto-creates
    When the user matches these rows:
      | name                          |
      | Sikat Kawat Baja {T}          |
      | SIKAT   KAWAT  BAJA {T}       |
      | Sikat Kawat\nBaja {T}         |
    Then row 1 is a new product
    And rows 1 and 2 take the same product
    And rows 1 and 3 take the same product
    And 1 active product is named "Sikat Kawat Baja {T}"

  Scenario: Two new sizes stay two products
    Given the import auto-creates
    When the user matches these rows:
      | name                          |
      | Selang Hidrolik {T} 1/2 IN    |
      | Selang Hidrolik {T} 3/4 IN    |
    Then row 1 is a new product
    And row 2 is a new product
    And rows 1 and 2 take different products

  Scenario Outline: Added rows never match each other, however far apart
    Given the import auto-creates
    When the user matches "Seal Kit Pompa Hidrolik {T}" as row 1 and "Seal Kit Pompa Hidrolik {T} Lengkap" as row <at>
    Then row 1 is a new product
    And row <at> is a new product
    And rows 1 and <at> take different products

    Examples:
      | at  |
      | 2   |
      | 100 |
      | 101 |
      | 250 |

  Scenario Outline: A rerun of an import gives each row what the first run gave
    Given the import auto-creates
    When the user matches these rows:
      | impaCode | name                   |
      | <first>  | Palu Besi Gagang {T}   |
      | <second> | Palu Besi Gagang {T}   |
    And the user matches the same rows again
    Then each row takes what it took before

    Examples:
      | first | second |
      | {C1}  |        |
      |       | {C1}   |

  Scenario: A coded and a codeless request of one text make one product
    Given the import auto-creates
    When the user matches these rows:
      | impaCode | name                   |
      | {C1}     | Palu Besi Gagang {T}   |
      |          | Palu Besi Gagang {T}   |
    Then rows 1 and 2 take the same product
    And 1 active product is named "Palu Besi Gagang {T}"

  Scenario Outline: A NUL byte anywhere fails the whole import and keeps nothing
    Given the import auto-creates
    When the user matches <n> new rows where row <bad> holds a NUL byte
    Then the response status is 422
    And no product names "{T}"

    Examples:
      | n   | bad |
      | 3   | 1   |
      | 3   | 3   |
      | 150 | 140 |

  Scenario Outline: A request longer than a product name is cut between words
    Given the import auto-creates
    When the user matches one row repeating "<word>" <times> times
    Then the response status is 200
    And row 1 is a new product
    And row 1 names at most 500 characters cut between words

    Examples:
      | word            | times |
      | Kawat{T}        | 60    |
      | Kuningan        | 56    |
      | Ünïcödé         | 70    |
      | A               | 300   |

  Scenario: An unmatched request longer than a product name offers a cut name
    When the user matches one row repeating "Kawat{T}" 60 times
    Then row 1 takes no product
    And row 1 names at most 500 characters cut between words

  Scenario: A group header shared by two requests is dropped from each new name
    When the user matches these rows:
      | name                                         |
      | Ball Bearings 62\nBALL BEARING {T} 6205ZZ    |
      | Ball Bearings 62\nBALL BEARING {T} 6206ZZ    |
    Then row 1 takes no product
    And row 1 asks to create "BALL BEARING {T} 6205ZZ"
    And row 2 asks to create "BALL BEARING {T} 6206ZZ"
    And row 1 requests code "" for "Ball Bearings 62\nBALL BEARING {T} 6205ZZ"

  Scenario: A header naming one request alone stays in its new name
    When the user matches these rows:
      | name                                         |
      | Ball Bearings 62\nBALL BEARING {T} 6205ZZ    |
    Then row 1 asks to create "Ball Bearings 62 BALL BEARING {T} 6205ZZ"

  Scenario: A series header covering the part below is dropped
    When the user matches these rows:
      | name                                          |
      | Series 6200ZZ\nBALL BEARING {T} 6205ZZ        |
    Then row 1 asks to create "BALL BEARING {T} 6205ZZ"

  Scenario: A product added from a grouped request is named without the header
    Given the import auto-creates
    When the user matches these rows:
      | name                                         |
      | Ball Bearings 62\nBALL BEARING {T} 6205ZZ    |
      | Ball Bearings 62\nBALL BEARING {T} 6206ZZ    |
    Then row 1 takes a product named "BALL BEARING {T} 6205ZZ"
    And row 2 takes a product named "BALL BEARING {T} 6206ZZ"

  Scenario Outline: Rows sharing a code or a text report one added product, however far apart
    Given the import auto-creates
    When the user matches "<first>" coded "<c1>" as row 1 and "<second>" coded "<c2>" as row <at>
    Then row 1 comes from CREATED
    And row <at> comes from CREATED
    And rows 1 and <at> take the same product
    And row <at> takes a product named "<first>"

    Examples:
      | first                 | c1   | second                  | c2   | at  |
      | Jaket Pelampung {T}   |      | JAKET  pelampung {T}    |      | 2   |
      | Jaket Pelampung {T}   |      | JAKET  pelampung {T}    |      | 101 |
      | Jaket Pelampung {T}   | {C1} | Life Jacket {T}         | {C1} | 2   |
      | Jaket Pelampung {T}   | {C1} | Life Jacket {T}         | {C1} | 101 |
      | Jaket Pelampung {T}   | {C1} | Jaket Pelampung {T}     |      | 2   |
      | Jaket Pelampung {T}   | {C1} | Jaket Pelampung {T}     |      | 101 |

  Scenario Outline: A voltage range or a size across an X keeps every number on its unit
    Given the catalog holds "<product>"
    When the user matches the row "<asked>"
    Then row 1 takes "<product>"

    Examples:
      | product                   | asked                          |
      | LAMPU SOROT {T} 240V      | LAMPU SOROT {T} 220-240V       |
      | LAMPU SOROT {T} 220V      | LAMPU SOROT {T} 220-240 VOLT   |
      | TARPAULIN {T} 10 X 5 M    | TARPAULIN {T} 10X5 METER       |

  Scenario: A size in brackets costs the product nothing
    Given the catalog holds "OIL SEAL {T} TC 6205 (ID 25MM, OD 52MM)"
    When the user matches the row "OIL SEAL {T} TC 6205"
    Then row 1 takes "OIL SEAL {T} TC 6205 (ID 25MM, OD 52MM)"
    And row 1 is not marked for review

  Scenario: A row number the product lacks only flags the offer
    Given the catalog holds "BEARING HOUSING {T} 6205 2RS"
    When the user matches the row "BEARING HOUSING {T} 6205 2RS 25"
    Then row 1 takes "BEARING HOUSING {T} 6205 2RS"
    And row 1 review says "Angka 25 di request tidak ada di nama offer."

  Scenario: The review names every gap at once
    Given the catalog holds "BALL BEARING {T} 6205 ZZ NSK"
    When the user matches the row "BALL BEARING {T} 6205ZZ C3 SKF 6200"
    Then row 1 takes "BALL BEARING {T} 6205 ZZ NSK"
    And row 1 review says "Angka 6200, kode C3 dan merek SKF di request tidak ada di nama offer. Periksa lagi sebelum dikirim."

  Scenario: A past offer of a product holding another code is not a coded row's history
    Given the catalog holds "Produk Kode Lain {T}" with IMPA code "{C9}"
    And client A had a sent quotation offering "Produk Kode Lain {T}" for "Lampu Sorot {T} Dek"
    When the user matches the row "Lampu Sorot {T} Dek" with IMPA code "{C2}"
    Then row 1 takes no product

  Scenario Outline: A code marked in the request text becomes the row's code
    Given the catalog holds "Kunci Ring Pas {T}" with IMPA code "{C1}"
    When the user matches the row "<asked>"
    Then row 1 takes "Kunci Ring Pas {T}"
    And row 1 comes from IMPA_EXACT
    And row 1 requests code "{C1}" for "Permintaan Kunci {T}"

    Examples:
      | asked                              |
      | Permintaan Kunci {T} IMPA {C1}     |
      | Permintaan Kunci {T} (IMPA {C1})   |
      | Permintaan Kunci {T} IMPA: {C1}    |
      | IMPA{C1} Permintaan Kunci {T}      |
      | Permintaan Kunci {T} - IMPA {C1}   |

  Scenario: A bare code in the request text stays text
    Given the catalog holds "Kunci Ring Pas {T}" with IMPA code "{C1}"
    When the user matches the row "Kunci Ring Pas {T} {C1}"
    Then row 1 does not take "Kunci Ring Pas {T}"
    And row 1 requests code "" for "Kunci Ring Pas {T} {C1}"

  Scenario: Two long requests alike up to the cut give one product on every run
    Given the import auto-creates
    When the user matches these rows:
      | name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
      | Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Ujung Satu |
      | Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Kawat{T} Ujung Dua  |
    And the user matches the same rows again
    Then each row takes what it took before
