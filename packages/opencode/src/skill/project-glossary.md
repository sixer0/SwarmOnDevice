# Project glossary: generated from the project database, never edited

Use this in a project that has a project database (docs/00_register/data/project.sqlite; always in a G3
enterprise mission): before you plan, when you write a row note, work report or document, and when a
document needs a glossary. Companion skill: database-standard.

docs/00_register/glossary.md is generated from the meaning dictionary of the project database (concepts,
synonyms, distinct-from reasons and the "Singkatan" section of project abbreviations). Its first line is
the marker `<!-- swarm:glossary generated; do not edit -->`. The data tools write it again in the same
call after every dictionary change (datum-studio_studio_data_open with create, datum-studio_studio_data_concept,
datum-studio_studio_data_migrate). It is the one list of terms of the project.

## Rules
1. Never edit, rewrite, copy over or delete glossary.md, by hand or by script. A file without the marker,
   or a link, is refused with DATA_GLOSSARY_HANDWRITTEN: report it to the person; do not add the marker
   or delete the file yourself.
2. To change a term, change the dictionary through datum-studio_studio_data_concept (meaning, synonyms,
   distinctFrom, abbreviations with a recorded decision; see database-standard). The glossary follows in
   the same call and the reply names its path and term count.
3. Read glossary.md before planning, at the start of every row that plans, collects, analyses or writes
   in a database project. Plan with its terms, not with words of your own.
4. Use the preferred term everywhere: plans, row notes, work reports and documents. A synonym is a
   search aid, never the word you write. Where a term could be read two ways, add its concept id once.
5. A term you need is missing: do not invent a meaning. Register the concept, or name the gap as an
   issue in your report.
6. Language: meanings and descriptions are Indonesian prose; concept ids, tables and columns are English
   identifiers (for example product.price, source_ref).
7. Abbreviations: only the release list and the "Singkatan" section. A new one needs a recorded decision.

## Document glossary
1. In a Studio document the glossary (section "Glosarium", columns ISTILAH, ARTI, RUMAH) is pasted, never
   typed: call datum-studio_studio_data_open with glossaryBlock true and put the returned glossary table
   block, unchanged, into the chapter or appendix slot.
2. ISTILAH is the term, ARTI the meaning and unit, RUMAH the concept id; an abbreviation row has RUMAH
   abbr:<abbreviation> and ARTI ending "(singkatan dari <expansion>)". The block carries the sha256 of
   the glossary it came from.
3. Do not add, drop or reword rows. After a dictionary change, paste a fresh block.

## Check before issue (verifier)
datum-studio_studio_data_check on the document returns findings, never refusals:

| Finding | Meaning | Fix |
|---|---|---|
| GLOSSARY_BLOCK_STALE | the block's sha256 is not the current glossary | paste a fresh block |
| GLOSSARY_TERM_UNKNOWN | a block row is not a dictionary term | paste a fresh block |
| GLOSSARY_MEANING_DIFFERS | ARTI differs from the dictionary | paste a fresh block; never edit it |
| GLOSSARY_SYNONYM_USED | prose uses a synonym (count, first 10 places) | write the preferred term |

Tell the person in plain Indonesian which terms changed and why; point to glossary.md, do not retype it.
