# LEED Documentation Tracker: MVP mockup

Interactive mockup with sample, fictional data. Anyone with the link can:

- **Comment on any section**: click the speech bubble next to a heading or card.
- **Mark up text**: select any text, then click "Comment on this text".
- **Write in the Top 3 outcomes tab**: outcome, how we will know we achieved it, how we will track and document it. Saves as you type.
- **Download the meeting files** from the Meeting files tab.

Comments and outcomes are stored in a shared Supabase database (keys in `config.js`, tables in `supabase-setup.sql`).
This page is built from the source mockup by `tools/build.py` in the HGA workspace. Edit the source, not `index.html`.
