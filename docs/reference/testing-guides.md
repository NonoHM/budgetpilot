# Testing guides beyond the security standards

For contributors who plan the tests of a feature or a release.

Security standards such as ASVS ask whether the app is safe. They do not ask
whether it opens on the address a person types. The guides below ask that kind of
question.

They are supporting reading. No requirement here binds the project, and nothing
here is a claim of conformance. The standards that bind are in
[AGENTS.md](../../AGENTS.md#references).

## The example that led to this page

In 1.7.0, pages failed when the app was opened at `http://` and an IP address
([#2014](https://github.com/NonoHM/budgetpilot/issues/2014)). They called
`crypto.randomUUID`, which browsers keep for secure contexts. The tests used
`localhost`, which browsers treat as secure even without HTTPS.

Nothing was missing from the security checks. What was missing was a line in the
list of ways to open the app.

## Which guide answers which question

| Question                                           | Guide                                                                  | Copy                                                                                  |
| -------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| What does the app depend on, and how is it used?   | [HTSM 6.0](#htsm-list-what-can-vary)                                   | Link only                                                                             |
| Which combinations are worth a test?               | [NIST SP 800-142](#nist-sp-800-142-choose-the-combinations)            | Link only                                                                             |
| What stops working without HTTPS?                  | [Secure contexts, W3C and MDN](#secure-contexts-what-needs-https)      | [MDN list](./standards/mdn-secure-contexts/features_restricted_to_secure_contexts.md) |
| Which browsers and devices?                        | [GOV.UK Service Manual](#govuk-service-manual-choose-the-browsers)     | Link only                                                                             |
| Does the install guide work, and can it be undone? | [ISTQB Technical Test Analyst](#istqb-test-the-installation)           | Link only                                                                             |
| Is a whole kind of quality forgotten?              | [ISO/IEC 25010:2023](#isoiec-25010-check-that-no-quality-is-forgotten) | Link only                                                                             |
| Does the app survive an error?                     | [Yuan et al., 2014](#yuan-et-al-test-the-error-paths)                  | Link only                                                                             |
| Is the project itself well run?                    | [OSPS Baseline 2026.08.28](#osps-baseline-check-the-project)           | [Checklist](./standards/osps-baseline-2026.08.28/2026-08-28-checklist.md)             |
| What happens when a service we call fails?         | [Google SRE launch checklist](#google-sre-prepare-for-failures)        | Link only                                                                             |

« Link only » means that the licence does not allow a copy here, or that the address
is stable enough without one. The addresses, versions and reading dates are in the
[registry](../../.claude/skills/cite/references/registry.md) of the `cite` skill.

## Plan the tests of a release

1. List what can vary, with the Platform, Operations and Time lists of HTSM. Take the
   values from the install guides, not from the test setup.
2. Test every value at least once. #2014 needed one way in, `http://` and an IP address,
   whatever the database, the browser or the proxy.
3. Cover the pairs of values. Add the groups of three that carry the most risk.
4. Read the nine families of ISO/IEC 25010. For each one, name a test or write why
   there is none.
5. Write down what was not tested. [How each release is
   tested](../explanation/release-testing.md) has a section for it.

When a bug reaches a release, find the list it was missing from and add the line
there. A test for that one bug leaves the next missing line in place.

## The guides

### HTSM: list what can vary

The Heuristic Test Strategy Model, version 6.0 (2024), by James Bach, is a five-page
list of things to think about when choosing tests. It gives prompts, not pass or fail
requirements.

Its « Platform » list is the one that fits #2014: « Everything on which the product
depends (and that is outside your project) ». For BudgetPilot, that is the browser,
the address, the proxy, the database, the container engine and the host.

Three more lists are worth a pass:

- **Operations**: how people use the app, by mistake and at the limits too.
- **Time**: two tabs at once, slow networks, interruptions. Look under « Function »
  for time zones and time-outs.
- **Data**: none, one, many, the maximum, and damaged files.

[Read HTSM](https://www.developsense.com/resource/htsm.pdf). Copyright Satisfice, Inc.,
with no licence to redistribute it.

### NIST SP 800-142: choose the combinations

_Practical Combinatorial Testing_ (2010) explains how to test a few combinations
instead of all of them. Its rule (page 5): « Most failures are induced by single factor
faults or by the joint combinatorial effect (interaction) of two factors, with
progressively fewer failures induced by interactions between three or more factors. »

Pairs are a floor, not a proof. The same guide says that pairwise testing « may miss
10% to 40% or more of system bugs » (page 1). In its NASA example, one value alone
triggered 67% of the failures, two values 93%, and three values 98% (page 5).

The method only combines the values it is given. It cannot tell that one is missing,
which is why HTSM comes first.

[Read SP 800-142](https://nvlpubs.nist.gov/nistpubs/legacy/sp/nistspecialpublication800-142.pdf).

### Secure contexts: what needs HTTPS

The W3C specification says which addresses a browser trusts. Section 3.1 accepts
`https`, the hosts `127.0.0.0/8` and `::1/128`, and, in browsers that always resolve
it to the machine itself, `localhost`. An address such as `http://192.168.1.42:3000`
is not in the list.

So a test on `127.0.0.1` hides the same bugs as a test on `localhost`. Use a network
address of the machine.

Two lists say what such an address loses:

- The [MDN page](./standards/mdn-secure-contexts/features_restricted_to_secure_contexts.md)
  names 52 features and 2 methods. It is good to read, but coarse: « Web Crypto API »
  is listed whole, while `crypto.getRandomValues` works without HTTPS.
- TypeScript's `lib.dom.d.ts` marks interfaces and methods with « Available only in
  secure contexts », down to `crypto.randomUUID`. A lint rule can read it, but it is not
  complete: geolocation, notifications and `getUserMedia` carry no mark.

A rule that refuses these features needs both lists.

[Read the specification](https://www.w3.org/TR/secure-contexts/).

### GOV.UK Service Manual: choose the browsers

The British government publishes the browsers its services must be tested in, and
says that they cover about 98% of the most popular browsers used on GOV.UK. Since
February 2026, the list has been Chrome, Edge, Firefox and Safari, plus Samsung
Internet on Android.

The figures are those of British visitors, so take the list as a starting point.
Playwright runs the Chromium, Firefox and WebKit engines. It does not run Safari on
an iPhone or Samsung Internet.

[Read the list](https://www.gov.uk/service-manual/technology/designing-for-different-browsers-and-devices).
It changes about once a year.

### ISTQB: test the installation

Section 4.7.2 of the Advanced Level syllabus _Technical Test Analyst_, version 4.0
(2021), lists what an installation test checks. Among its objectives:

- « Validating that the software can be installed by following the instructions in an
  installation manual », with the different configurations, for a first install and for
  an update.
- A failure during the installation does not leave the system « in an undefined state ».
- « Validating that the software can be downgraded or uninstalled ».

[Read the syllabus](https://www.istqb.org/wp-content/uploads/2024/11/ISTQB-CTAL-TTA_Syllabus_v4.0.pdf).
Extracts may be copied for non-commercial use with the source.

### ISO/IEC 25010: check that no quality is forgotten

The 2023 edition sorts the quality of a product into nine families. ISO sells the
text, so the questions below are ours, not the standard's.

| Family                 | Question for BudgetPilot                                                  |
| ---------------------- | ------------------------------------------------------------------------- |
| Functional suitability | Are the totals right, and is a needed step missing?                       |
| Performance efficiency | Is it still fast with years of transactions, on a small server?           |
| Compatibility          | Does it read the files of other tools, and run beside other containers?   |
| Interaction capability | Can a person succeed without help, with a keyboard or a screen reader?    |
| Reliability            | What is left after a cut, a full disk or a lost connection?               |
| Security               | Covered by ASVS and AISVS.                                                |
| Maintainability        | Can a change be made and tested without breaking something else?          |
| Flexibility            | Does it install, update and move to another machine, database or address? |
| Safety                 | Can a wrong figure or a lost record harm someone, and does the app warn?  |

#2014 belongs to flexibility, which the 2011 edition called portability.

[See the standard](https://www.iso.org/standard/78176.html) at ISO. The
[arc42 quality model](https://quality.arc42.org/standards/iso-25010) describes the
families for free, but puts testability under flexibility. The table in the ISTQB Test
Analyst syllabus 4.0 puts it under maintainability.

### Yuan et al.: test the error paths

_Simple Testing Can Prevent Most Critical Failures_ (OSDI 2014) studied 198 failures of
five distributed data systems. Of the catastrophic ones, 92% came from « incorrect
handling of non-fatal errors explicitly signaled in software », and in 58% simple tests
of the error handling code could have found the fault.

Those systems are far larger than BudgetPilot, so the figures do not carry over. The
lesson does: for each call that can fail, test what the code does when it fails.

[Read the paper](https://www.usenix.org/conference/osdi14/technical-sessions/presentation/yuan).

### OSPS Baseline: check the project

The Open Source Project Security Baseline, by the OpenSSF, covers the project rather
than the app: access, releases, documentation, tests and vulnerability reports. Its
requirements have three levels.

It would not have found #2014. It is here because the other guides on this page say
little about how the project is run. For example, `OSPS-QA-06.02` (Level 3) reads: « The project
documentation MUST clearly document when and how tests are run. »

The [OSPS Baseline self-assessment](./osps-baseline.md) gives the position of BudgetPilot on each
requirement.

### Google SRE: prepare for failures

Google's launch checklist dates from about 2005 and was written for data centers. Most of
it does not apply to an app that one person hosts at home. Two parts do:

- **System reliability and failover**: detecting that a service has died, restarting
  without affecting users, and time-outs, retries and error handling.
- **External dependencies**: what still works when a third party does not answer. For
  BudgetPilot, that is the bank connection, exchange rates, prices, mail and the local
  model.

[Read the checklist](https://sre.google/sre-book/launch-checklist/). Its licence, CC
BY-NC-ND 4.0, forbids commercial use, so there is no copy here.

## See also

- [How each release is tested](../explanation/release-testing.md): what is done today.
- [Third-party standards](./standards/README.md): the copies and their licences.
- [Troubleshooting](../troubleshooting.md), if you run BudgetPilot and something fails.
