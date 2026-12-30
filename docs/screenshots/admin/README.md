# Admin screenshots

Captured with `scripts/doc-screenshots.mjs`, group `admin`, at 1280 pixels wide
against a running instance in English.

The group signs in as the instance's administrator (`DOC_ADMIN_EMAIL`,
`DOC_ADMIN_PASSWORD`, by default the demo seed's bootstrap admin) and arranges
the page through the real routes when it is missing: an account created from
an invitation, and an invitation left pending, so neither list is
photographed empty.

`users-desktop.png` is the Members tab and `invitations-desktop.png` the
Invitations tab. Both lists are short, so neither shows the search and the
filter: those appear past ten rows.

`join-desktop.png` is the sign-up form that the pending invitation opens, in a
browser signed in to nothing. An invitation link is shown once, so the shot needs
the run that creates it: take it on a fresh instance.
