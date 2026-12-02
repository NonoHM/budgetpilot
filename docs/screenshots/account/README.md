# Account screenshots

Captured with `scripts/doc-screenshots.mjs`, group `account`, at 1920x1080
against a running instance in English.

`overview-desktop.png` is the whole page down to the sessions list. Taken in
the one-run capture on a fresh demo instance, it reads _2 ACTIVE_. A run
after many scripted logins reads more, and a page reading _12 ACTIVE_
teaches the wrong thing about what a session is: reshoot on a fresh
instance.

The two-factor card appears in this image in its **off** state, which is
correct for a page that goes on to explain how to turn it on. The enabled
state is in `two-factor/`.

`accounts-desktop.png` is the Accounts card, and it needs the instance to hold
**at least one account**, which means at least one import. The section renders
its heading either way, and the empty state is a different picture with a
different sentence, so the shot **asserts its premise before the file is
written**: at least one row carrying a Rename control. Without that assertion a
capture taken on an instance that had never imported would quietly write the
empty state under a caption describing rows.
