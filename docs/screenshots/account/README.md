# Account screenshots

Captured with `scripts/doc-screenshots.mjs`, group `account`, at 1280 pixels wide
against a running instance in English.

Settings is split into three tabs, and each shot opens the one it needs:
Preferences (`/settings`), Account and security (`/settings?view=account`)
and Data (`/settings?view=data`).

`overview-desktop.png` is the Preferences tab: the Language and currency card
and the Appearance card. `language-desktop.png` frames the first card and
`appearance-desktop.png` the second, which asserts that the System, Light
and Dark theme choices are on the page before the file is written.

`navigation-open-desktop.png` and `navigation-collapsed-desktop.png` show the left column on the
dashboard, each with the pointer where the page tells the reader to put it.

`amounts-hidden-desktop.png` is the dashboard after a press on **Hide amounts**. The shot shows them
again once written, since the choice is a cookie the later groups would keep.

`profile-desktop.png` is the **Name and date of birth** window, filled in and not saved, so the
other shots keep the email at the foot of the column.

`sessions-desktop.png` is on the Account and security tab. Taken in the
one-run capture on a fresh demo instance, its badge reads _2 ACTIVE_. A run
after many scripted logins reads more, and a badge reading _32 ACTIVE_
teaches the wrong thing about what a session is: reshoot on a fresh
instance.

`accounts-desktop.png` is the Accounts card, and it needs the instance to hold
**at least one account**, which means at least one import. The section renders
its heading either way, and the empty state is a different picture with a
different sentence, so the shot **asserts its premise before the file is
written**: at least one row carrying a Rename control. Without that assertion a
capture taken on an instance that had never imported would quietly write the
empty state under a caption describing rows.
