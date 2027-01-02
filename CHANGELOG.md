# Changelog

## [1.8.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v1.7.0...budgetpilot-v1.8.0) (2027-01-02)


### Features

* **admin:** give and take back the administrator role ([#2001](https://github.com/NonoHM/budgetpilot/issues/2001)) ([1c2bf42](https://github.com/NonoHM/budgetpilot/commit/1c2bf4231722cbd52b825e74aa417720f5427ea8))
* **admin:** suspend a member, and end a member's sessions ([#2070](https://github.com/NonoHM/budgetpilot/issues/2070)) ([ddd9f43](https://github.com/NonoHM/budgetpilot/commit/ddd9f434589e8e97f2a3089dac6160ba16046603))
* **ai:** a route for the assistant, and the member's choice ([#2053](https://github.com/NonoHM/budgetpilot/issues/2053)) ([ec25757](https://github.com/NonoHM/budgetpilot/commit/ec2575796e152e4431ac8687ab9d8d7db64a1732))
* **ai:** answer a member's question with their own data, on the server ([#2009](https://github.com/NonoHM/budgetpilot/issues/2009)) ([81f098a](https://github.com/NonoHM/budgetpilot/commit/81f098a6fa7a45661dd4805b5f50870cd903ebd9)), refs [#1995](https://github.com/NonoHM/budgetpilot/issues/1995) [#1575](https://github.com/NonoHM/budgetpilot/issues/1575) [#1363](https://github.com/NonoHM/budgetpilot/issues/1363)
* **ai:** give the app the series the assistant's charts draw ([#2047](https://github.com/NonoHM/budgetpilot/issues/2047)) ([84df257](https://github.com/NonoHM/budgetpilot/commit/84df257b976e3264500a2714b4c631dbebbd7516))
* **assistant:** speak the OpenAI-compatible protocol, and offer tools ([#2005](https://github.com/NonoHM/budgetpilot/issues/2005)) ([1fec8e8](https://github.com/NonoHM/budgetpilot/commit/1fec8e81a4b943cc190f3a55049f176e9bf26788))
* **auth:** change your own email address, once the new one is confirmed ([#2066](https://github.com/NonoHM/budgetpilot/issues/2066)) ([cecd4b7](https://github.com/NonoHM/budgetpilot/commit/cecd4b70b6c67d4adc86b09be21f9692a9826b32)), refs [#2030](https://github.com/NonoHM/budgetpilot/issues/2030)
* **auth:** check who may do what in one place, from one table ([#2056](https://github.com/NonoHM/budgetpilot/issues/2056)) ([fc45d86](https://github.com/NonoHM/budgetpilot/commit/fc45d869f94f863eebe827cc2e5186a3fb10cb92))
* **auth:** choose a forgotten password again by email ([#2046](https://github.com/NonoHM/budgetpilot/issues/2046)) ([cdf80b8](https://github.com/NonoHM/budgetpilot/commit/cdf80b83f9ac86f8fe2d689e03b8f0096aa0642b)), refs [#2029](https://github.com/NonoHM/budgetpilot/issues/2029)
* **auth:** end a temporary password and say what a reset opens ([#2036](https://github.com/NonoHM/budgetpilot/issues/2036)) ([30f560a](https://github.com/NonoHM/budgetpilot/commit/30f560a817e65e8b36afb68e1e0b78a74b8b4cb0)), refs [#1429](https://github.com/NonoHM/budgetpilot/issues/1429) [#836](https://github.com/NonoHM/budgetpilot/issues/836)
* **auth:** tell every administrator when the mails about access are turned off ([#2061](https://github.com/NonoHM/budgetpilot/issues/2061)) ([#2063](https://github.com/NonoHM/budgetpilot/issues/2063)) ([ec132d8](https://github.com/NonoHM/budgetpilot/commit/ec132d81a7f9ef8a1983e16841ddf24d71b582bc))
* **auth:** tell the account's address when its access changes ([#2058](https://github.com/NonoHM/budgetpilot/issues/2058)) ([269de2a](https://github.com/NonoHM/budgetpilot/commit/269de2ac89e0d097e695f182a66dba0df36b477c))
* **charts:** move a chart to its new period, and slow the motion down ([#2016](https://github.com/NonoHM/budgetpilot/issues/2016)) ([#2059](https://github.com/NonoHM/budgetpilot/issues/2059)) ([a365820](https://github.com/NonoHM/budgetpilot/commit/a365820355b7a553f77b73405c9459b249bbecde))
* **import:** keep a deleted bank or file transaction deleted ([#1870](https://github.com/NonoHM/budgetpilot/issues/1870)) ([#2074](https://github.com/NonoHM/budgetpilot/issues/2074)) ([be2acba](https://github.com/NonoHM/budgetpilot/commit/be2acba9677f6c8a2fa55284361d9bf1e20a5931))
* **mail:** give every mail one clean look ([#2064](https://github.com/NonoHM/budgetpilot/issues/2064)) ([df4fd08](https://github.com/NonoHM/budgetpilot/commit/df4fd08e4514a90010c3de4ddde5a4dbb80c4d55))
* **settings:** choose the colours of incomes and expenses ([#2072](https://github.com/NonoHM/budgetpilot/issues/2072)) ([46c06a9](https://github.com/NonoHM/budgetpilot/commit/46c06a961f1e5dba161faf36ae66ab4210788af9))
* **ui:** say the detail of a savings goal's curve and of the donut ([#2028](https://github.com/NonoHM/budgetpilot/issues/2028)) ([14344b6](https://github.com/NonoHM/budgetpilot/commit/14344b615a6cb02941f49bc4f12dc523db915b3a)), refs [#2021](https://github.com/NonoHM/budgetpilot/issues/2021) [#1946](https://github.com/NonoHM/budgetpilot/issues/1946)


### Bug Fixes

* **auth:** keep Safari signed in on http://localhost ([#2035](https://github.com/NonoHM/budgetpilot/issues/2035)) ([ae8b9cb](https://github.com/NonoHM/budgetpilot/commit/ae8b9cba85c5223ae2f183dc05cd106b00eb5a28)), refs [#2020](https://github.com/NonoHM/budgetpilot/issues/2020)
* **auth:** stop one IPv6 visitor from locking the others out behind the proxy ([#2008](https://github.com/NonoHM/budgetpilot/issues/2008)) ([d9d8d86](https://github.com/NonoHM/budgetpilot/commit/d9d8d86872d3891742d820a15000cbb574f03ef7)), refs [#1435](https://github.com/NonoHM/budgetpilot/issues/1435)
* **bank-sync:** keep the same accounts when a bank consent is renewed ([#2003](https://github.com/NonoHM/budgetpilot/issues/2003)) ([e2d2d0b](https://github.com/NonoHM/budgetpilot/commit/e2d2d0b0ca263bfa4f026906bb72d426bd77a781)), refs [#1996](https://github.com/NonoHM/budgetpilot/issues/1996)
* **bank-sync:** read only the accounts of the connection's own consent ([#1997](https://github.com/NonoHM/budgetpilot/issues/1997)) ([a8a89dd](https://github.com/NonoHM/budgetpilot/commit/a8a89dd28bb3dfa808c5a75e65d056f69452963c))
* **bank-sync:** withdraw the bank consent when its connection goes ([#2057](https://github.com/NonoHM/budgetpilot/issues/2057)) ([3f57e67](https://github.com/NonoHM/budgetpilot/commit/3f57e674a65da3b0555cf216cf97899a24b96513))
* dashboard rows that open, Add on Transactions, a close button on sheets ([#2012](https://github.com/NonoHM/budgetpilot/issues/2012)) ([6adec61](https://github.com/NonoHM/budgetpilot/commit/6adec61d48f8915d4d2be09176c36e673bfc52c0))
* nothing stored twice after a lost answer, nor an import cut from its split ([#2013](https://github.com/NonoHM/budgetpilot/issues/2013)) ([ff2a782](https://github.com/NonoHM/budgetpilot/commit/ff2a782a24f3aa4e53775e3260983993e85f0421))
* small gaps of the blind tests, lists, refusals, exports by category and receipt search ([#1998](https://github.com/NonoHM/budgetpilot/issues/1998)) ([8ed3bd7](https://github.com/NonoHM/budgetpilot/commit/8ed3bd7e65a11ea99ed66167ee8be6a6b8bac06c))
* **ui:** make every screen readable, named and usable with large text ([#2043](https://github.com/NonoHM/budgetpilot/issues/2043)) ([6645e16](https://github.com/NonoHM/budgetpilot/commit/6645e164a19544dbed1330f8c99809055e9088e1))
* **ui:** run every page over plain HTTP on a home network ([#2017](https://github.com/NonoHM/budgetpilot/issues/2017)) ([ee2ad79](https://github.com/NonoHM/budgetpilot/commit/ee2ad791e260ddeede69bd5b3654cfb9edff545c))


### Documentation

* **assistant:** choose a local model and design the in-app assistant ([#2004](https://github.com/NonoHM/budgetpilot/issues/2004)) ([461ad4b](https://github.com/NonoHM/budgetpilot/commit/461ad4baa881633f4c5bdd7a6af71e3cf4794f14))
* **design:** no text that is not needed, the rest behind the info icon ([#2007](https://github.com/NonoHM/budgetpilot/issues/2007)) ([aa3659a](https://github.com/NonoHM/budgetpilot/commit/aa3659a2eb5d0ff415f23d780377c010fe26de2c))
* **reference:** archive the testing guides security standards leave out ([e3a2d6c](https://github.com/NonoHM/budgetpilot/commit/e3a2d6c9df239721507a579803fa5297594e85ec))
* **reference:** archive the testing guides security standards leave out ([#2018](https://github.com/NonoHM/budgetpilot/issues/2018)) ([e3a2d6c](https://github.com/NonoHM/budgetpilot/commit/e3a2d6c9df239721507a579803fa5297594e85ec))

## [1.7.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v1.6.0...budgetpilot-v1.7.0) (2027-01-01)


### Features

* **admin:** members and invitations as searched pages of 50 ([#1903](https://github.com/NonoHM/budgetpilot/issues/1903)) ([06cf4ec](https://github.com/NonoHM/budgetpilot/commit/06cf4eca145275445ee830f48006920555e0688b))
* **admin:** one page per category of settings ([#1892](https://github.com/NonoHM/budgetpilot/issues/1892)) ([26591c9](https://github.com/NonoHM/budgetpilot/commit/26591c902931138cae710e1a78bc8c3748af5a0c))
* **admin:** open five more instance settings ([#1873](https://github.com/NonoHM/budgetpilot/issues/1873)) ([93e56d0](https://github.com/NonoHM/budgetpilot/commit/93e56d0516c80e08b0dd0da711ebc6353c41fbef))
* **alerts:** let each member set the unusual spending, forecast and bills thresholds ([#1918](https://github.com/NonoHM/budgetpilot/issues/1918)) ([d1fcc98](https://github.com/NonoHM/budgetpilot/commit/d1fcc9878e30b165dde3455daf1a2c3350e5b8c5))
* **alerts:** send a member's alerts by email to a confirmed address ([#1887](https://github.com/NonoHM/budgetpilot/issues/1887)) ([d2362e5](https://github.com/NonoHM/budgetpilot/commit/d2362e5067cf3a834a7cdbdf45114244e8aaa486))
* **api:** add and change categories, tags and accounts ([#1839](https://github.com/NonoHM/budgetpilot/issues/1839)) ([a507bff](https://github.com/NonoHM/budgetpilot/commit/a507bff61ad9f0f0885d2f587157ab76300e5aa2))
* **api:** connect an AI assistant with a local MCP server ([#1896](https://github.com/NonoHM/budgetpilot/issues/1896)) ([a136b4c](https://github.com/NonoHM/budgetpilot/commit/a136b4cfd85454c7aa14881a94a33d55f8c11c7f))
* **api:** delete with an access token, after a wait the member can stop ([#1872](https://github.com/NonoHM/budgetpilot/issues/1872)) ([33a18e5](https://github.com/NonoHM/budgetpilot/commit/33a18e5cb82aa8a74ca45b1a7b155a49b1de05d1))
* **api:** one choice per subject in the form that creates a token ([#1864](https://github.com/NonoHM/budgetpilot/issues/1864)) ([1dbf1d0](https://github.com/NonoHM/budgetpilot/commit/1dbf1d043a1e35e520f50af086db777f32ea859d)), refs [#1856](https://github.com/NonoHM/budgetpilot/issues/1856)
* **api:** read goals, rules, tags and the net worth curve ([#1812](https://github.com/NonoHM/budgetpilot/issues/1812)) ([fd37b16](https://github.com/NonoHM/budgetpilot/commit/fd37b16433c7a14a1cc1a1403e586fa3e0bdbcb0))
* **api:** read imports, banks, statement balances, receipts ([#1831](https://github.com/NonoHM/budgetpilot/issues/1831)) ([85e528c](https://github.com/NonoHM/budgetpilot/commit/85e528c9b15b4db151446957838dda3ea0000062))
* **api:** read notes, recurring payments and alerts ([#1818](https://github.com/NonoHM/budgetpilot/issues/1818)) ([f3f3200](https://github.com/NonoHM/budgetpilot/commit/f3f32002d527798a12efbfd8e7f2c7315356600c))
* **api:** read reports and exchange rates ([#1825](https://github.com/NonoHM/budgetpilot/issues/1825)) ([7bc9c73](https://github.com/NonoHM/budgetpilot/commit/7bc9c73c808a369e7ed537529c0c397b33c0e028))
* **api:** write goals, rules, payments, alerts and exchange rates ([#1847](https://github.com/NonoHM/budgetpilot/issues/1847)) ([df6cf61](https://github.com/NonoHM/budgetpilot/commit/df6cf61b544c0aefb9ba64552fc426581652efd3)), refs [#1801](https://github.com/NonoHM/budgetpilot/issues/1801)
* **api:** write splits, transfers, receipts and statement balances ([#1857](https://github.com/NonoHM/budgetpilot/issues/1857)) ([4703a39](https://github.com/NonoHM/budgetpilot/commit/4703a397ff8f22406e6ad6aa31334e9647ac5a62))
* **auth:** give an administrator a way back in from the server ([#1830](https://github.com/NonoHM/budgetpilot/issues/1830)) ([008ffff](https://github.com/NonoHM/budgetpilot/commit/008ffff1a6d01c96d90dd34544f133e4ee0c5a19))
* **auth:** let the instance require two-factor authentication ([#1853](https://github.com/NonoHM/budgetpilot/issues/1853)) ([fd3b8ac](https://github.com/NonoHM/budgetpilot/commit/fd3b8acea6bfe7057216a712e44128b3725582d2)), refs [#1740](https://github.com/NonoHM/budgetpilot/issues/1740) [#155](https://github.com/NonoHM/budgetpilot/issues/155)
* **dashboard:** move, resize, hide and add the blocks of the dashboard ([#1926](https://github.com/NonoHM/budgetpilot/issues/1926)) ([0e02ec0](https://github.com/NonoHM/budgetpilot/commit/0e02ec0aa7b7e4986995e8c459798b7b9e3ea42e)), refs [#1882](https://github.com/NonoHM/budgetpilot/issues/1882)
* **dashboard:** one to-do list, each line with its action ([#1889](https://github.com/NonoHM/budgetpilot/issues/1889)) ([7c5bd7c](https://github.com/NonoHM/budgetpilot/commit/7c5bd7c5778eff8fcb180e704ead07e59a760702)), refs [#1880](https://github.com/NonoHM/budgetpilot/issues/1880)
* **dashboard:** show the end-of-month balance as a range ([#1866](https://github.com/NonoHM/budgetpilot/issues/1866)) ([f7a962b](https://github.com/NonoHM/budgetpilot/commit/f7a962bac63cf61298f95c1226eec5630d6d4569)), refs [#1194](https://github.com/NonoHM/budgetpilot/issues/1194)
* **dashboard:** show three rows of a list inside a page ([#1915](https://github.com/NonoHM/budgetpilot/issues/1915)) ([21d3a46](https://github.com/NonoHM/budgetpilot/commit/21d3a462ca526408bd54a8ec6a2808811f27ed4e)), refs [#1805](https://github.com/NonoHM/budgetpilot/issues/1805)
* **database:** copy the SQLite database before an update changes it ([#1823](https://github.com/NonoHM/budgetpilot/issues/1823)) ([1db63b8](https://github.com/NonoHM/budgetpilot/commit/1db63b8bbb25593a3aadc0fe15efc911d884c730))
* **display:** hide every amount on screen with one press ([#1865](https://github.com/NonoHM/budgetpilot/issues/1865)) ([d6e9882](https://github.com/NonoHM/budgetpilot/commit/d6e98821816bc75435e6b27d4fc3577b81a8bdfd))
* **export:** add an Excel workbook to the transaction export ([#1817](https://github.com/NonoHM/budgetpilot/issues/1817)) ([f15c3f1](https://github.com/NonoHM/budgetpilot/commit/f15c3f1d7af0be88f033086d967f4d5a338a16c1)), refs [#1721](https://github.com/NonoHM/budgetpilot/issues/1721)
* **export:** add the receipts to an export, in one ZIP ([#1845](https://github.com/NonoHM/budgetpilot/issues/1845)) ([66f4a04](https://github.com/NonoHM/budgetpilot/commit/66f4a04789387cef15ce3cb1c881a30e5bb3f512)), refs [#1553](https://github.com/NonoHM/budgetpilot/issues/1553)
* **export:** export the transactions as a PDF ([#1834](https://github.com/NonoHM/budgetpilot/issues/1834)) ([c0eae3a](https://github.com/NonoHM/budgetpilot/commit/c0eae3a93a9e24d55d1b14e626e9953062930d52))
* **export:** export the transactions as JSON ([#1859](https://github.com/NonoHM/budgetpilot/issues/1859)) ([b995d77](https://github.com/NonoHM/budgetpilot/commit/b995d772d39811e0729d6b27e9cf817649a32d31))
* **export:** export the transactions as OFX and QIF ([#1840](https://github.com/NonoHM/budgetpilot/issues/1840)) ([3e93594](https://github.com/NonoHM/budgetpilot/commit/3e935944a4375ccdada5ded1abfe8855fecf966d)), refs [#1553](https://github.com/NonoHM/budgetpilot/issues/1553)
* **export:** let a member and an administrator choose the look of a PDF ([#1844](https://github.com/NonoHM/budgetpilot/issues/1844)) ([b79eb3b](https://github.com/NonoHM/budgetpilot/commit/b79eb3bd0d0b121bcc6ee5d7e89693486778fc00)), refs [#1843](https://github.com/NonoHM/budgetpilot/issues/1843)
* **export:** one export dialog, an account filter and an export limit ([#1821](https://github.com/NonoHM/budgetpilot/issues/1821)) ([ff4d007](https://github.com/NonoHM/budgetpilot/commit/ff4d007b4a37aeae6772f11725c94364a9600fff))
* keep the page on screen when the connection drops ([#1891](https://github.com/NonoHM/budgetpilot/issues/1891)) ([29ab911](https://github.com/NonoHM/budgetpilot/commit/29ab9118cb19cc0b12f90908f4902a0f16018f61)), refs [#1881](https://github.com/NonoHM/budgetpilot/issues/1881)
* **logging:** log password, two-factor and session changes, and name the API token and assistant ([#1958](https://github.com/NonoHM/budgetpilot/issues/1958)) ([0fa09fc](https://github.com/NonoHM/budgetpilot/commit/0fa09fc5560382ca0ddd85493d762a7495c23bda))
* **mail:** optional mail server, with a test message ([#1869](https://github.com/NonoHM/budgetpilot/issues/1869)) ([eac5d1c](https://github.com/NonoHM/budgetpilot/commit/eac5d1c64e798056efb681880d3baf0e2221aea1)), refs [#1735](https://github.com/NonoHM/budgetpilot/issues/1735)
* **nav:** lead back to the screen that opened a page ([#1852](https://github.com/NonoHM/budgetpilot/issues/1852)) ([f58d437](https://github.com/NonoHM/budgetpilot/commit/f58d4377bda68a7093ad66f6590b80eaf16dcd63))
* **net-worth:** follow a loan down to its last payment ([#1838](https://github.com/NonoHM/budgetpilot/issues/1838)) ([66d6eda](https://github.com/NonoHM/budgetpilot/commit/66d6eda6674c141275d4dafe31f474634e991040))
* **net-worth:** follow the repayment of a card or an overdraft ([#1846](https://github.com/NonoHM/budgetpilot/issues/1846)) ([29e588d](https://github.com/NonoHM/budgetpilot/commit/29e588d4c04f35cda779a1fb41b1cb8e34eb9669)), refs [#191](https://github.com/NonoHM/budgetpilot/issues/191)
* **net-worth:** hold positions in an investment account ([#1964](https://github.com/NonoHM/budgetpilot/issues/1964)) ([0448f83](https://github.com/NonoHM/budgetpilot/commit/0448f83e96ad38e31e206b75e637303152dab1f3)), refs [#1460](https://github.com/NonoHM/budgetpilot/issues/1460)
* **net-worth:** read the prices of cryptocurrencies from CoinGecko ([#1978](https://github.com/NonoHM/budgetpilot/issues/1978)) ([d299ffa](https://github.com/NonoHM/budgetpilot/commit/d299ffa50d971d8d7571d9e1c71b1831e6b004df))
* **net-worth:** read the prices of positions from a source an administrator picks ([#1977](https://github.com/NonoHM/budgetpilot/issues/1977)) ([611b3b4](https://github.com/NonoHM/budgetpilot/commit/611b3b4a31bec436f005e5dab8ba247abf81d812))
* **net-worth:** show what an investment account earned ([#1972](https://github.com/NonoHM/budgetpilot/issues/1972)) ([3e808af](https://github.com/NonoHM/budgetpilot/commit/3e808afa3974bc7ef3e9a5fa15fea7f8420eb937)), refs [#1460](https://github.com/NonoHM/budgetpilot/issues/1460)
* **net-worth:** type the price of a position in its own currency ([#1974](https://github.com/NonoHM/budgetpilot/issues/1974)) ([a5eff73](https://github.com/NonoHM/budgetpilot/commit/a5eff734e73a59fd7b5f2bac3abc2b5c8ae5d1de)), refs [#1460](https://github.com/NonoHM/budgetpilot/issues/1460)
* optional name and date of birth on an account ([#1908](https://github.com/NonoHM/budgetpilot/issues/1908)) ([13fedbe](https://github.com/NonoHM/budgetpilot/commit/13fedbead1742f517de3bd0a5dc70454af5cb425)), refs [#1905](https://github.com/NonoHM/budgetpilot/issues/1905)
* **receipts:** keep a receipt before its transaction exists ([#1868](https://github.com/NonoHM/budgetpilot/issues/1868)) ([93d9587](https://github.com/NonoHM/budgetpilot/commit/93d95877ae29849b09db80e4e9d2df0864a9438b))
* **receipts:** link a kept receipt from its page, and unlink it ([#1888](https://github.com/NonoHM/budgetpilot/issues/1888)) ([6efca4a](https://github.com/NonoHM/budgetpilot/commit/6efca4a579e0656f7c63aa933f099b162c0cc216))
* **receipts:** make heavy photos lighter, and choose their format on export ([#1855](https://github.com/NonoHM/budgetpilot/issues/1855)) ([131f63b](https://github.com/NonoHM/budgetpilot/commit/131f63b1292d36670deb8fc36c17001556290dc5))
* **receipts:** turn the pages of the receipts to link, and find one by name ([#1954](https://github.com/NonoHM/budgetpilot/issues/1954)) ([e6b4276](https://github.com/NonoHM/budgetpilot/commit/e6b4276fc1b91880a24ff7b342fab8fa6b5a84fd))
* **search:** find pages, settings, names and transactions with Ctrl+K ([#1884](https://github.com/NonoHM/budgetpilot/issues/1884)) ([96cd0b4](https://github.com/NonoHM/budgetpilot/commit/96cd0b44efffaec0555bdbb432045cb933ec046b)), refs [#1875](https://github.com/NonoHM/budgetpilot/issues/1875)
* **search:** read a phrase as filters of Transactions ([#1899](https://github.com/NonoHM/budgetpilot/issues/1899)) ([6f18d44](https://github.com/NonoHM/budgetpilot/commit/6f18d4415c4f7e179ca7aba76546a09c4854de57))
* **settings:** give tags, accounts and remembered answers a page each ([#1962](https://github.com/NonoHM/budgetpilot/issues/1962)) ([5b9d401](https://github.com/NonoHM/budgetpilot/commit/5b9d4013cc30fd2429104a07bd450e0b4865ae96)), refs [#1909](https://github.com/NonoHM/budgetpilot/issues/1909)
* **settings:** show three sessions and three security events, the rest on their own pages ([#1973](https://github.com/NonoHM/budgetpilot/issues/1973)) ([3300860](https://github.com/NonoHM/budgetpilot/commit/33008601e638c7518306097dc48af6e68c4db57f)), refs [#1911](https://github.com/NonoHM/budgetpilot/issues/1911)
* **settings:** show three typed exchange rates, the rest on their own page ([#1919](https://github.com/NonoHM/budgetpilot/issues/1919)) ([4353d67](https://github.com/NonoHM/budgetpilot/commit/4353d67ddabae7fd808db6965c4672e30b69989f))
* **tables:** sort, search and page Rules, Categories, Imports and Reports ([#1975](https://github.com/NonoHM/budgetpilot/issues/1975)) ([14d5533](https://github.com/NonoHM/budgetpilot/commit/14d55335cafd4fbcb50b661ddcdc812441b20f50))
* **transactions:** choose and move the columns of the list ([#1934](https://github.com/NonoHM/budgetpilot/issues/1934)) ([34b91dd](https://github.com/NonoHM/budgetpilot/commit/34b91dd538f4553e906b2eb9ccf6fab8785cb655))
* **transactions:** give every proposed transfer its own page ([#1930](https://github.com/NonoHM/budgetpilot/issues/1930)) ([5f1fd77](https://github.com/NonoHM/budgetpilot/commit/5f1fd77ec2fd9c863ae9302e93b7c06aac10199b))
* **transactions:** sort the list and choose its rows per page ([#1897](https://github.com/NonoHM/budgetpilot/issues/1897)) ([896933a](https://github.com/NonoHM/budgetpilot/commit/896933a4159c8c5691752e48f00bbe2b41b405c1))
* **transactions:** tick several transactions, and file or tag them at once ([#1963](https://github.com/NonoHM/budgetpilot/issues/1963)) ([57cd00f](https://github.com/NonoHM/budgetpilot/commit/57cd00fe7ca39f01cfb31dc2c5ebd01ecfe7cbcf))
* **transactions:** write a note on a transaction ([#1949](https://github.com/NonoHM/budgetpilot/issues/1949)) ([de1507a](https://github.com/NonoHM/budgetpilot/commit/de1507ad3def59c566b639ccc3c6a37bf2590422))
* **ui:** lead Budgets, Reports and Transactions with their main figure ([#1885](https://github.com/NonoHM/budgetpilot/issues/1885)) ([4c79028](https://github.com/NonoHM/budgetpilot/commit/4c790282df6c73e07cda1e43ff174df39f33b2c0))
* **ui:** read a day of the month strip on Upcoming bills ([#1895](https://github.com/NonoHM/budgetpilot/issues/1895)) ([bbaa741](https://github.com/NonoHM/budgetpilot/commit/bbaa741ec82b295e9381e074c344bc9ff956219c))
* **ui:** show three rows of the last long lists ([#1953](https://github.com/NonoHM/budgetpilot/issues/1953)) ([b817fa6](https://github.com/NonoHM/budgetpilot/commit/b817fa6d341665f736e2105338312e45d8f48076))
* **upcoming-bills:** lead with what is left to pay ([#1867](https://github.com/NonoHM/budgetpilot/issues/1867)) ([ea28986](https://github.com/NonoHM/budgetpilot/commit/ea28986b9b009cf0f69525b16260d843204b89c2)), refs [#1863](https://github.com/NonoHM/budgetpilot/issues/1863)
* **upcoming-bills:** suggest yearly expenses seen a year apart ([#1862](https://github.com/NonoHM/budgetpilot/issues/1862)) ([e91450f](https://github.com/NonoHM/budgetpilot/commit/e91450fe0750461d7a42f8b881b902f6f5a0e2d9))


### Bug Fixes

* **alerts:** stop alerts to another address when the password or two-factor changes ([#1898](https://github.com/NonoHM/budgetpilot/issues/1898)) ([50ecd96](https://github.com/NonoHM/budgetpilot/commit/50ecd9627e209eca0aa6699e2e49ec071ec06a4e)), refs [#1886](https://github.com/NonoHM/budgetpilot/issues/1886)
* **bills:** settle one payment only, and let it be marked unpaid ([#1936](https://github.com/NonoHM/budgetpilot/issues/1936)) ([6fec75d](https://github.com/NonoHM/budgetpilot/commit/6fec75d0025ba26ab944c8cd37bbf44327d82107))
* **budget:** keep goals off debts and budgets on renamed categories ([#1924](https://github.com/NonoHM/budgetpilot/issues/1924)) ([4eaacf4](https://github.com/NonoHM/budgetpilot/commit/4eaacf4e2a3ddc77b8b7c6d698aa3f91c92e14ef))
* **budgets:** name the months « Fill from history » really averages ([#1810](https://github.com/NonoHM/budgetpilot/issues/1810)) ([821ee67](https://github.com/NonoHM/budgetpilot/commit/821ee67703622f7d2a8246d4a9e3b7f54e6faa58)), refs [#1787](https://github.com/NonoHM/budgetpilot/issues/1787) [#1794](https://github.com/NonoHM/budgetpilot/issues/1794)
* **deps:** refresh dependencies and Ollama before 1.7 ([#1980](https://github.com/NonoHM/budgetpilot/issues/1980)) ([c0b9fde](https://github.com/NonoHM/budgetpilot/commit/c0b9fde53b45dda5c5b1e4184366be3cff47b8e7))
* **forecast:** count an imported expense as money spent ([#1822](https://github.com/NonoHM/budgetpilot/issues/1822)) ([32984bd](https://github.com/NonoHM/budgetpilot/commit/32984bd6adcfb754c86d814552f76944235cd172))
* **import:** recognise a transaction added by hand when an export is imported again ([#1813](https://github.com/NonoHM/budgetpilot/issues/1813)) ([5b8ffbf](https://github.com/NonoHM/budgetpilot/commit/5b8ffbf9fe1a13b13057c4787d93db5feba0e4ab))
* **import:** recognise every line of an export that comes back ([#1815](https://github.com/NonoHM/budgetpilot/issues/1815)) ([cae42c3](https://github.com/NonoHM/budgetpilot/commit/cae42c313250b4348cbce9b0d8ca062af0fa19b8))
* **import:** start in one go when a busy database needs new duplicate keys ([#1811](https://github.com/NonoHM/budgetpilot/issues/1811)) ([f84c3b2](https://github.com/NonoHM/budgetpilot/commit/f84c3b28423a2a717e891564974a4e81e7801e05))
* **naming:** fold a long run of accents in linear time ([#1991](https://github.com/NonoHM/budgetpilot/issues/1991)) ([4311088](https://github.com/NonoHM/budgetpilot/commit/431108878d52367c0d70b0c7192c9c3ea58891f4))
* retry the tag clean-up, remove cut receipt uploads hourly, say where a crash came from ([#1923](https://github.com/NonoHM/budgetpilot/issues/1923)) ([8dbb54d](https://github.com/NonoHM/budgetpilot/commit/8dbb54dd7f872e80cd494b58de2d207070f33f76)), refs [#1829](https://github.com/NonoHM/budgetpilot/issues/1829) [#1854](https://github.com/NonoHM/budgetpilot/issues/1854) [#1833](https://github.com/NonoHM/budgetpilot/issues/1833)
* **security:** count receipts in the backup's log line, and classify every stored column ([#1947](https://github.com/NonoHM/budgetpilot/issues/1947)) ([5fe997e](https://github.com/NonoHM/budgetpilot/commit/5fe997ead20916c667e28d130d40ddcf489b659d))
* **transactions:** keep a long read whole when a row is deleted during it ([#1861](https://github.com/NonoHM/budgetpilot/issues/1861)) ([569b1d2](https://github.com/NonoHM/budgetpilot/commit/569b1d23b034ae053ec49bfe4c3289fafc455020)), refs [#1858](https://github.com/NonoHM/budgetpilot/issues/1858)
* **transactions:** let other requests in while a search runs on SQLite ([#1906](https://github.com/NonoHM/budgetpilot/issues/1906)) ([81de93b](https://github.com/NonoHM/budgetpilot/commit/81de93b0b56d4e59306faa236cccfa141a39f494)), refs [#1876](https://github.com/NonoHM/budgetpilot/issues/1876)
* **transactions:** start the list on a phone's first screen ([#1993](https://github.com/NonoHM/budgetpilot/issues/1993)) ([c85d3cd](https://github.com/NonoHM/budgetpilot/commit/c85d3cd34fefc6948337b60bb213e2a3320e227d))
* **ui:** close a goal's detail from a cross on phones ([#1944](https://github.com/NonoHM/budgetpilot/issues/1944)) ([45e0702](https://github.com/NonoHM/budgetpilot/commit/45e07029ed51c2c20e3fb25e26981fe10c867636))
* **ui:** survive two equal payments on one forecast day, and keep a wide table inside its card ([#1981](https://github.com/NonoHM/budgetpilot/issues/1981)) ([9d5d4b0](https://github.com/NonoHM/budgetpilot/commit/9d5d4b0687c2c97383b71285b94365bdaa29683f))
* **upcoming-bills:** mark a bill as paid from the phone's action sheet ([#1989](https://github.com/NonoHM/budgetpilot/issues/1989)) ([84f10e5](https://github.com/NonoHM/budgetpilot/commit/84f10e5944a6f4f81711b8f3be9cdb3dec207baf))


### Performance Improvements

* **bills:** read the year once, and draw fifty rows of a group at a time ([#1968](https://github.com/NonoHM/budgetpilot/issues/1968)) ([104c747](https://github.com/NonoHM/budgetpilot/commit/104c7478a90b006b4d2f86f0b1e26bedae5d0caf)), refs [#1907](https://github.com/NonoHM/budgetpilot/issues/1907) [#1959](https://github.com/NonoHM/budgetpilot/issues/1959)
* **budgets:** read the month's expenses once, and only the columns needed ([#1970](https://github.com/NonoHM/budgetpilot/issues/1970)) ([2e48659](https://github.com/NonoHM/budgetpilot/commit/2e486593fe90869614a2d622305c5d292d7efd30)), refs [#1907](https://github.com/NonoHM/budgetpilot/issues/1907)
* **categories:** count each category's transactions from one index ([#1956](https://github.com/NonoHM/budgetpilot/issues/1956)) ([12f908d](https://github.com/NonoHM/budgetpilot/commit/12f908d7e73b4af8f9710fa2fcc5a61d09ded147)), refs [#1907](https://github.com/NonoHM/budgetpilot/issues/1907)
* **dashboard:** read each month once, however many blocks show it ([#1938](https://github.com/NonoHM/budgetpilot/issues/1938)) ([f7caef9](https://github.com/NonoHM/budgetpilot/commit/f7caef9115e40e8294340fdf607a7480bba15240)), refs [#1902](https://github.com/NonoHM/budgetpilot/issues/1902)
* **net-worth:** look for a loan payment only when a debt is entered ([853bb6d](https://github.com/NonoHM/budgetpilot/commit/853bb6df5da1dec3e73a0008d002251da68de0eb)), refs [#1907](https://github.com/NonoHM/budgetpilot/issues/1907)
* **net-worth:** look for a loan payment only when a debt is entered ([#1957](https://github.com/NonoHM/budgetpilot/issues/1957)) ([853bb6d](https://github.com/NonoHM/budgetpilot/commit/853bb6df5da1dec3e73a0008d002251da68de0eb))
* **reports:** read only the view shown, and compare a month in progress with the same days ([#1969](https://github.com/NonoHM/budgetpilot/issues/1969)) ([1b732ac](https://github.com/NonoHM/budgetpilot/commit/1b732ac51899ffe853b04af836820ed379298456))
* **transactions:** find transfer pairs without reading the whole history ([#1914](https://github.com/NonoHM/budgetpilot/issues/1914)) ([7429162](https://github.com/NonoHM/budgetpilot/commit/7429162da7f94bb03282e07eecbd7c3ff6e3a4c7)), refs [#1900](https://github.com/NonoHM/budgetpilot/issues/1900)
* **transactions:** open the list within 0.8 s at a million rows ([#1929](https://github.com/NonoHM/budgetpilot/issues/1929)) ([42a0814](https://github.com/NonoHM/budgetpilot/commit/42a0814865587f97636b4b31935fbdd69462074b)), refs [#1917](https://github.com/NonoHM/budgetpilot/issues/1917)
* **transactions:** resume a batched read without sorting the range again ([#1971](https://github.com/NonoHM/budgetpilot/issues/1971)) ([546c2de](https://github.com/NonoHM/budgetpilot/commit/546c2de05b546fc794013e5bb98ff08e24a397ef))
* **transactions:** search a million rows in the database ([#1952](https://github.com/NonoHM/budgetpilot/issues/1952)) ([7a9b23e](https://github.com/NonoHM/budgetpilot/commit/7a9b23e27f962bcdb0ef23f605fc5ee2f8bc3994)), refs [#1904](https://github.com/NonoHM/budgetpilot/issues/1904)


### Documentation

* add step-by-step captures to the user pages ([#1835](https://github.com/NonoHM/budgetpilot/issues/1835)) ([bb9d27a](https://github.com/NonoHM/budgetpilot/commit/bb9d27a67d2f3b61f5693782e68ffc23309768d5))
* bring the known limitations back in line with the code ([#1797](https://github.com/NonoHM/budgetpilot/issues/1797)) ([f7a55d4](https://github.com/NonoHM/budgetpilot/commit/f7a55d4bdfb53c90c044f69d7d128f9ebda3c925))
* complete the 1.7 pages and retake the screenshots ([#1988](https://github.com/NonoHM/budgetpilot/issues/1988)) ([7024609](https://github.com/NonoHM/budgetpilot/commit/70246092749a149c32f2719843f041d797566b38))


### Maintenance

* **agents:** add the plan-work and ui-design skills, and see open pull requests from the cloud ([#1850](https://github.com/NonoHM/budgetpilot/issues/1850)) ([0bc2073](https://github.com/NonoHM/budgetpilot/commit/0bc20733a205e9b5e0583c25c00cf20ffe06f41b))
* **agents:** pick the next piece from the release scope, not from the bug list ([#1806](https://github.com/NonoHM/budgetpilot/issues/1806)) ([c16dcb4](https://github.com/NonoHM/budgetpilot/commit/c16dcb415f3914e0b72f302af6b45a0cf29946dd))

## [1.6.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v1.5.0...budgetpilot-v1.6.0) (2026-12-28)


### Features

* **accounts:** ask to unlock before deleting a transaction a statement checked ([#1727](https://github.com/NonoHM/budgetpilot/issues/1727)) ([a44e64d](https://github.com/NonoHM/budgetpilot/commit/a44e64d5981e7d6652f1c347aff78c08627edff2)), refs [#187](https://github.com/NonoHM/budgetpilot/issues/187)
* **accounts:** check an account against a bank statement ([#187](https://github.com/NonoHM/budgetpilot/issues/187)) ([#1663](https://github.com/NonoHM/budgetpilot/issues/1663)) ([fd198b8](https://github.com/NonoHM/budgetpilot/commit/fd198b8ee327891c83484dd8da8b1ee8dd6c648d))
* **accounts:** close a statement difference with one dated adjustment ([#1703](https://github.com/NonoHM/budgetpilot/issues/1703)) ([de884a9](https://github.com/NonoHM/budgetpilot/commit/de884a9dc5e4d667f059c148f3a8db4857f8e0a4)), refs [#187](https://github.com/NonoHM/budgetpilot/issues/187)
* **admin:** change the instance's settings from the admin page ([#1737](https://github.com/NonoHM/budgetpilot/issues/1737)) ([#1761](https://github.com/NonoHM/budgetpilot/issues/1761)) ([4f61797](https://github.com/NonoHM/budgetpilot/commit/4f6179741dbea5ab6b3e4e720a50099ff5344bd4))
* **alerts:** send alerts as browser notifications ([#1760](https://github.com/NonoHM/budgetpilot/issues/1760)) ([246eb47](https://github.com/NonoHM/budgetpilot/commit/246eb47fe2eb80f47dcaa063244dca3a9ddde772)), refs [#1734](https://github.com/NonoHM/budgetpilot/issues/1734)
* **alerts:** send alerts to a phone through ntfy, Gotify or Apprise ([#1729](https://github.com/NonoHM/budgetpilot/issues/1729)) ([ab25263](https://github.com/NonoHM/budgetpilot/commit/ab25263fef2b1368f4b66021e4ba2e759bdfc8fa)), refs [#1458](https://github.com/NonoHM/budgetpilot/issues/1458)
* **alerts:** show alerts inside the app, with a count on a bell ([#1709](https://github.com/NonoHM/budgetpilot/issues/1709)) ([a447b6f](https://github.com/NonoHM/budgetpilot/commit/a447b6fb551f65c73002a91efacba8387482b36c)), refs [#1458](https://github.com/NonoHM/budgetpilot/issues/1458) [#1716](https://github.com/NonoHM/budgetpilot/issues/1716)
* **api:** add and change transactions with an access token ([#1767](https://github.com/NonoHM/budgetpilot/issues/1767)) ([b329a8e](https://github.com/NonoHM/budgetpilot/commit/b329a8e664df06f74aa52d1b7c433a09f6499163)), refs [#1731](https://github.com/NonoHM/budgetpilot/issues/1731)
* **api:** personal access tokens and a read-only API ([#1756](https://github.com/NonoHM/budgetpilot/issues/1756)) ([b988fb7](https://github.com/NonoHM/budgetpilot/commit/b988fb7a15c064663b8e0e3e42799287802bbce2)), refs [#1523](https://github.com/NonoHM/budgetpilot/issues/1523)
* **api:** write budgets and entered net worth with an access token ([#1731](https://github.com/NonoHM/budgetpilot/issues/1731)) ([#1769](https://github.com/NonoHM/budgetpilot/issues/1769)) ([129108e](https://github.com/NonoHM/budgetpilot/commit/129108eaaeaca24a20c25db8d300b35cce03c4fe))
* **app:** add a transaction from the installed app's icon, and keep no page after sign-out ([#1708](https://github.com/NonoHM/budgetpilot/issues/1708)) ([1ca451e](https://github.com/NonoHM/budgetpilot/commit/1ca451ed35accd5bb4cc986fed94e8db2edac484)), refs [#1191](https://github.com/NonoHM/budgetpilot/issues/1191) [#823](https://github.com/NonoHM/budgetpilot/issues/823)
* **budgets:** fill budgets from what was really spent ([#1635](https://github.com/NonoHM/budgetpilot/issues/1635)) ([6777928](https://github.com/NonoHM/budgetpilot/commit/6777928d306258b42a151e01209a5f69a6db5a15))
* **budgets:** redesign the history fill as rows to keep or leave out ([#1522](https://github.com/NonoHM/budgetpilot/issues/1522)) ([#1637](https://github.com/NonoHM/budgetpilot/issues/1637)) ([5505d42](https://github.com/NonoHM/budgetpilot/commit/5505d423f0c8fe545073b89955f3de060c0a4475))
* **nav:** collapse the desktop navigation column to its icons ([#1658](https://github.com/NonoHM/budgetpilot/issues/1658)) ([74004d4](https://github.com/NonoHM/budgetpilot/commit/74004d4b42ec07de4b7bfd71b412fdcfcfc4ac1d))
* **nav:** fold the navigation column's groups from their heading ([#1687](https://github.com/NonoHM/budgetpilot/issues/1687)) ([2b69ac7](https://github.com/NonoHM/budgetpilot/commit/2b69ac77556764cbe70595dbc74979ffbcdd1aa3))
* **net-worth:** open the statement check from an account linked to an import ([#1686](https://github.com/NonoHM/budgetpilot/issues/1686)) ([5366bf1](https://github.com/NonoHM/budgetpilot/commit/5366bf128f92a91a547f3b74d8051706cca3b8f0))
* **rules:** apply an edited rule to the rows it already filed ([#1619](https://github.com/NonoHM/budgetpilot/issues/1619)) ([#1627](https://github.com/NonoHM/budgetpilot/issues/1627)) ([a252328](https://github.com/NonoHM/budgetpilot/commit/a2523283624512edab2c88accfd11400b0e7bc07))
* **rules:** narrow a rule by account, direction and amount, and let it add tags ([#1457](https://github.com/NonoHM/budgetpilot/issues/1457)) ([#1620](https://github.com/NonoHM/budgetpilot/issues/1620)) ([509f1ac](https://github.com/NonoHM/budgetpilot/commit/509f1ac2c30791bd5e3b896cfbe25f9d10c7b693))
* **rules:** offer a rule after a manual correction, propose from 2 of the last 3 ([#1521](https://github.com/NonoHM/budgetpilot/issues/1521)) ([#1625](https://github.com/NonoHM/budgetpilot/issues/1625)) ([053212c](https://github.com/NonoHM/budgetpilot/commit/053212c07fa13e8e8346cb9bc0a5af0461bd8a13))
* **rules:** suggest rules on /rules from the member's corrections ([#1521](https://github.com/NonoHM/budgetpilot/issues/1521)) ([#1631](https://github.com/NonoHM/budgetpilot/issues/1631)) ([e76d56d](https://github.com/NonoHM/budgetpilot/commit/e76d56d2e1c5e094488e10b51869fdb4db710da1))
* **security:** confirm access once, with the password or a code, to end sessions ([#1679](https://github.com/NonoHM/budgetpilot/issues/1679)) ([516b1a7](https://github.com/NonoHM/budgetpilot/commit/516b1a7d5e2cc89ab8d98fb761bbe503393b495d)), refs [#1668](https://github.com/NonoHM/budgetpilot/issues/1668)
* **security:** name the device of each session in the sessions list ([#1664](https://github.com/NonoHM/budgetpilot/issues/1664)) ([0e6497e](https://github.com/NonoHM/budgetpilot/commit/0e6497e28af53d8006b3d9c36ca53ac09cef5b6f))
* **security:** refuse common passwords and rate a new one as it is typed ([#824](https://github.com/NonoHM/budgetpilot/issues/824)) ([#1719](https://github.com/NonoHM/budgetpilot/issues/1719)) ([a045326](https://github.com/NonoHM/budgetpilot/commit/a0453261a179a05dfd2970774e071345c7ac2ccc)), refs [#511](https://github.com/NonoHM/budgetpilot/issues/511) [#244](https://github.com/NonoHM/budgetpilot/issues/244)
* **security:** show each member their recent security activity ([#1192](https://github.com/NonoHM/budgetpilot/issues/1192)) ([#1641](https://github.com/NonoHM/budgetpilot/issues/1641)) ([f324c17](https://github.com/NonoHM/budgetpilot/commit/f324c170f25171044333e1706aad0191b18027b0))
* **security:** show the device and network behind each security event ([#1692](https://github.com/NonoHM/budgetpilot/issues/1692)) ([75403f2](https://github.com/NonoHM/budgetpilot/commit/75403f23b53e89288dad44f4a99c7025e815530c)), refs [#1642](https://github.com/NonoHM/budgetpilot/issues/1642)
* **transactions:** attach receipts to a transaction ([#1754](https://github.com/NonoHM/budgetpilot/issues/1754)) ([7e4fe86](https://github.com/NonoHM/budgetpilot/commit/7e4fe86383927f2a2501402f36c1f905543898d3)), refs [#1459](https://github.com/NonoHM/budgetpilot/issues/1459)
* **transactions:** show a clean payee name for every bank label ([#1520](https://github.com/NonoHM/budgetpilot/issues/1520)) ([#1626](https://github.com/NonoHM/budgetpilot/issues/1626)) ([97f61da](https://github.com/NonoHM/budgetpilot/commit/97f61dad651b1fc6d57b17ef43abc06701afe21e))
* **ui:** answer a save, a choice, a handled row and a page change with motion ([#1704](https://github.com/NonoHM/budgetpilot/issues/1704)) ([6b4fd5b](https://github.com/NonoHM/budgetpilot/commit/6b4fd5b71c7ecc9a6c3e459aefd3b2f1cc80ec1f)), refs [#1673](https://github.com/NonoHM/budgetpilot/issues/1673)
* **ui:** lead the dashboard with an ink card whose figures move when they change ([#1670](https://github.com/NonoHM/budgetpilot/issues/1670)) ([#1682](https://github.com/NonoHM/budgetpilot/issues/1682)) ([c08b2f1](https://github.com/NonoHM/budgetpilot/commit/c08b2f1c2a0bd995e18994035c1b6a23b6063201))
* **ui:** put the sign-in pages in one frame with an ink panel and the month as a ribbon ([#1690](https://github.com/NonoHM/budgetpilot/issues/1690)) ([3efaa17](https://github.com/NonoHM/budgetpilot/commit/3efaa17ed652ab0389c364cd6934cde2b76ec1c4)), refs [#1681](https://github.com/NonoHM/budgetpilot/issues/1681)
* **ui:** set titles in Bricolage Grotesque and text in Stack Sans, and redraw the logo ([#1675](https://github.com/NonoHM/budgetpilot/issues/1675)) ([baf4cc7](https://github.com/NonoHM/budgetpilot/commit/baf4cc79e9df6ad48dad52cbc4693ba1c6791a68))


### Bug Fixes

* **alerts:** ask for the password before sending alerts to a new address ([#1791](https://github.com/NonoHM/budgetpilot/issues/1791)) ([b76da59](https://github.com/NonoHM/budgetpilot/commit/b76da59f0e76a839d040c9f7e23381540e7dae00))
* **backup:** bound what a restored file costs to check and write ([#1757](https://github.com/NonoHM/budgetpilot/issues/1757)) ([06b5df7](https://github.com/NonoHM/budgetpilot/commit/06b5df72671c642ad58cb584f6319465d1710cba)), refs [#1436](https://github.com/NonoHM/budgetpilot/issues/1436)
* **budgets:** keep category choices across prefill windows ([#1647](https://github.com/NonoHM/budgetpilot/issues/1647)) ([d115846](https://github.com/NonoHM/budgetpilot/commit/d115846c04aff63e45b823459b6dad1ecd7f5071))
* **deps:** bump bits-ui ([#1684](https://github.com/NonoHM/budgetpilot/issues/1684)) ([213ef15](https://github.com/NonoHM/budgetpilot/commit/213ef15ba547da51d170b3a5c13970bbe18c63ee))
* **deps:** bump the npm-runtime group across 1 directory with 4 updates ([#1648](https://github.com/NonoHM/budgetpilot/issues/1648)) ([cbf5970](https://github.com/NonoHM/budgetpilot/commit/cbf5970cb36da6d24b26d3a61da9dacedd5675b8))
* **deps:** move the runtime base to the distroless digest carrying libc6 deb13u6 ([#1654](https://github.com/NonoHM/budgetpilot/issues/1654)) ([1bf64cf](https://github.com/NonoHM/budgetpilot/commit/1bf64cfeef5114996d189876946de1b00f889312))
* **deps:** refresh dependencies before 1.6 and build on Node 26.15.1 ([#1782](https://github.com/NonoHM/budgetpilot/issues/1782)) ([f5c775f](https://github.com/NonoHM/budgetpilot/commit/f5c775f1cf68388c66dc304c92a0299931d94eaf))
* **import:** bound what a statement file costs to read ([#1748](https://github.com/NonoHM/budgetpilot/issues/1748)) ([acdb8e5](https://github.com/NonoHM/budgetpilot/commit/acdb8e5d4fb364e7545aefd4df5824586444700e)), refs [#1433](https://github.com/NonoHM/budgetpilot/issues/1433) [#1432](https://github.com/NonoHM/budgetpilot/issues/1432)
* **import:** import files of up to 1,000 rows, show whole help texts, correct the restore steps ([#1793](https://github.com/NonoHM/budgetpilot/issues/1793)) ([a46aa7b](https://github.com/NonoHM/budgetpilot/commit/a46aa7bde258db131abad00e62ca24c45a8dd70c))
* **import:** make the money out and money in answers feel like buttons ([#1665](https://github.com/NonoHM/budgetpilot/issues/1665)) ([c9e925f](https://github.com/NonoHM/budgetpilot/commit/c9e925ffd0806c939b7ff2ff546315c500ba7560))
* **import:** skip the sign question when the statement defines the direction ([#1645](https://github.com/NonoHM/budgetpilot/issues/1645)) ([b2e9d42](https://github.com/NonoHM/budgetpilot/commit/b2e9d425f208e38b38c0ea2c75b21e56856483cf))
* **import:** store what the statement says, and refuse impossible dates ([#1696](https://github.com/NonoHM/budgetpilot/issues/1696)) ([abbed88](https://github.com/NonoHM/budgetpilot/commit/abbed88035c7b0504cd2b52c2f8baacb57f18fb1)), refs [#1563](https://github.com/NonoHM/budgetpilot/issues/1563) [#1565](https://github.com/NonoHM/budgetpilot/issues/1565) [#1601](https://github.com/NonoHM/budgetpilot/issues/1601) [#1659](https://github.com/NonoHM/budgetpilot/issues/1659)
* **insights:** refuse a model answer the validator raises on as unusable ([#1610](https://github.com/NonoHM/budgetpilot/issues/1610)) ([#1652](https://github.com/NonoHM/budgetpilot/issues/1652)) ([8f5c582](https://github.com/NonoHM/budgetpilot/commit/8f5c5826dc04028944acccd5056caa0779a7b2cf))
* **money:** accept amounts above one million ([#1741](https://github.com/NonoHM/budgetpilot/issues/1741)) ([#1745](https://github.com/NonoHM/budgetpilot/issues/1745)) ([0fec3d5](https://github.com/NonoHM/budgetpilot/commit/0fec3d51f268db54906516b2f2ce5284d17dbef2))
* never lose a budget or leave a row out of a total without saying so ([#1694](https://github.com/NonoHM/budgetpilot/issues/1694)) ([f008440](https://github.com/NonoHM/budgetpilot/commit/f0084404ce3035cc2e618656870b5be387edbd2b)), refs [#1561](https://github.com/NonoHM/budgetpilot/issues/1561) [#1562](https://github.com/NonoHM/budgetpilot/issues/1562) [#1584](https://github.com/NonoHM/budgetpilot/issues/1584)
* **rules:** preview what the apply writes, and keep every backup restorable ([#1695](https://github.com/NonoHM/budgetpilot/issues/1695)) ([8cb9266](https://github.com/NonoHM/budgetpilot/commit/8cb926689d5b0ed9be8730fb9532ef8780fdc7d8)), refs [#1614](https://github.com/NonoHM/budgetpilot/issues/1614) [#1615](https://github.com/NonoHM/budgetpilot/issues/1615) [#1586](https://github.com/NonoHM/budgetpilot/issues/1586)
* **settings:** keep the recovery codes on screen until they are saved ([#1777](https://github.com/NonoHM/budgetpilot/issues/1777)) ([5ab8bf0](https://github.com/NonoHM/budgetpilot/commit/5ab8bf06603e52092c5cea1204458d5a62399b59)), refs [#1411](https://github.com/NonoHM/budgetpilot/issues/1411)
* **tags:** clear the active descendant when the picker closes ([#1646](https://github.com/NonoHM/budgetpilot/issues/1646)) ([63c7378](https://github.com/NonoHM/budgetpilot/commit/63c73782b472f4221af73ca32c30ac40b35493ea))
* **transactions:** leave ignored proposals out of « Accept all », and update the 1.6 guides ([#1779](https://github.com/NonoHM/budgetpilot/issues/1779)) ([98bbb88](https://github.com/NonoHM/budgetpilot/commit/98bbb8893abeabe9dbeeb9abb3e1284be03cc985)), refs [#1776](https://github.com/NonoHM/budgetpilot/issues/1776) [#774](https://github.com/NonoHM/budgetpilot/issues/774) [#1119](https://github.com/NonoHM/budgetpilot/issues/1119) [#1138](https://github.com/NonoHM/budgetpilot/issues/1138) [#1677](https://github.com/NonoHM/budgetpilot/issues/1677)
* **ui:** draw a switch that is off so it can be seen ([#1764](https://github.com/NonoHM/budgetpilot/issues/1764)) ([29f46d8](https://github.com/NonoHM/budgetpilot/commit/29f46d847a8cfb87f89cdff09d5a041e2a81b5df))
* **ui:** enter an expense without a minus, and ask about dates on a screen of its own ([#1771](https://github.com/NonoHM/budgetpilot/issues/1771)) ([6cdc1c1](https://github.com/NonoHM/budgetpilot/commit/6cdc1c1f97be468e746f4776efffd00f0f79f144))
* **ui:** go back to the light off state of a switch ([#1765](https://github.com/NonoHM/budgetpilot/issues/1765)) ([f829043](https://github.com/NonoHM/budgetpilot/commit/f82904378e9c7d4dbe0273e5db60cc67a952afdd))
* **ui:** keep the blue off checkboxes and the calendar on small screens ([#1743](https://github.com/NonoHM/budgetpilot/issues/1743)) ([aa70c25](https://github.com/NonoHM/budgetpilot/commit/aa70c252cc45102ba4e52bb930707b13b28afb96)), refs [#1746](https://github.com/NonoHM/budgetpilot/issues/1746)
* **ui:** show large amounts whole on every screen ([#1744](https://github.com/NonoHM/budgetpilot/issues/1744)) ([#1763](https://github.com/NonoHM/budgetpilot/issues/1763)) ([d13c670](https://github.com/NonoHM/budgetpilot/commit/d13c67071da0412cfef7df43d16941123abe7676))


### Behaviour and internals

* **ui:** draw every icon through the shared Lucide Icon ([#1770](https://github.com/NonoHM/budgetpilot/issues/1770)) ([257a676](https://github.com/NonoHM/budgetpilot/commit/257a6768995664075f228fdf1a1cfdaeb28e213f)), refs [#1693](https://github.com/NonoHM/budgetpilot/issues/1693)
* **ui:** say what every delete touches in one shared list ([#1710](https://github.com/NonoHM/budgetpilot/issues/1710)) ([b46a64b](https://github.com/NonoHM/budgetpilot/commit/b46a64b2d7be42c33bcfecd8885fc7fe4ec3bf16)), refs [#161](https://github.com/NonoHM/budgetpilot/issues/161)


### Build and packaging

* **deps:** move the runtime to Node 26 LTS ([#1623](https://github.com/NonoHM/budgetpilot/issues/1623)) ([01cf538](https://github.com/NonoHM/budgetpilot/commit/01cf5380582d41992e8c3103abbc46ddca24569e))
* **deps:** upgrade paraglide-js to 3.5.0 ([#1622](https://github.com/NonoHM/budgetpilot/issues/1622)) ([a44bcab](https://github.com/NonoHM/budgetpilot/commit/a44bcaba4a67254f25a12176f73c7076667af8bc)), refs [#1611](https://github.com/NonoHM/budgetpilot/issues/1611)


### Documentation

* add a searchable documentation website, published at each release ([#1680](https://github.com/NonoHM/budgetpilot/issues/1680)) ([3899c76](https://github.com/NonoHM/budgetpilot/commit/3899c76649e794ec6707019cf15fe374b35aa8cb)), refs [#1678](https://github.com/NonoHM/budgetpilot/issues/1678)
* date the final check of the 1.6.0 release ([#1796](https://github.com/NonoHM/budgetpilot/issues/1796)) ([15b66c0](https://github.com/NonoHM/budgetpilot/commit/15b66c00dc5bfe5895fc63ace0fb885b0023aa8f))
* **design:** bring PRODUCT.md and DESIGN.md to the current Impeccable format ([#1676](https://github.com/NonoHM/budgetpilot/issues/1676)) ([3c51310](https://github.com/NonoHM/budgetpilot/commit/3c513100bde4e15b828bbecd056181f13f8605a8))
* retake every screenshot on the 1.6 screens, readable and cropped ([#1783](https://github.com/NonoHM/budgetpilot/issues/1783)) ([e31c753](https://github.com/NonoHM/budgetpilot/commit/e31c75321f1e5d47824c67542a56b360ed91cea9))
* show the left column, how a release is tested, and a daily routine ([#1790](https://github.com/NonoHM/budgetpilot/issues/1790)) ([1e4a140](https://github.com/NonoHM/budgetpilot/commit/1e4a14097caa891073c5788e46f11dedb69ec480))


### Maintenance

* **agents:** let an agent start the start-session skill itself ([#1655](https://github.com/NonoHM/budgetpilot/issues/1655)) ([be02866](https://github.com/NonoHM/budgetpilot/commit/be028668875cd91bdf8a99a26b7654275042f98b))
* **agents:** write the owner's repeated corrections into the skills ([#1653](https://github.com/NonoHM/budgetpilot/issues/1653)) ([7bbc926](https://github.com/NonoHM/budgetpilot/commit/7bbc926c2dfae6c7e17d795134535e9d4744fbca))
* **deps-dev:** bump @astrojs/markdown-satteri ([#1683](https://github.com/NonoHM/budgetpilot/issues/1683)) ([8895667](https://github.com/NonoHM/budgetpilot/commit/8895667e65531e07f797d92283044051f062c3a2))
* **deps-dev:** bump the npm-dev group across 1 directory with 11 updates ([#1662](https://github.com/NonoHM/budgetpilot/issues/1662)) ([471c0df](https://github.com/NonoHM/budgetpilot/commit/471c0df62755347484ddf659bc1a1d4e0f6e22ff))
* **deps-dev:** bump the npm-lint-tooling group across 1 directory with 4 updates ([#1649](https://github.com/NonoHM/budgetpilot/issues/1649)) ([7f44483](https://github.com/NonoHM/budgetpilot/commit/7f4448387e07dd0be22e58db5217aa2bbeda204c))
* **deps-dev:** lift the documentation site's CSS parsers past their advisories ([#1691](https://github.com/NonoHM/budgetpilot/issues/1691)) ([95f4c90](https://github.com/NonoHM/budgetpilot/commit/95f4c904634eee44f8871fb18ca7a8063f3be47d))

## [1.5.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v1.4.0...budgetpilot-v1.5.0) (2026-12-05)


### Features

* **admin:** say each role and date the way the rest of the app does ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1547](https://github.com/NonoHM/budgetpilot/issues/1547)) ([3cff71f](https://github.com/NonoHM/budgetpilot/commit/3cff71fe17406a409f81393a9f93e33a73f58944))
* **bank-sync:** read the currency the bank declares on each row ([#695](https://github.com/NonoHM/budgetpilot/issues/695)) ([#1503](https://github.com/NonoHM/budgetpilot/issues/1503)) ([4bbee0c](https://github.com/NonoHM/budgetpilot/commit/4bbee0c5c62b0ada4b496d6a139d065adb1d45de))
* **bills:** declare a recurring payment that links imported payments ([#189](https://github.com/NonoHM/budgetpilot/issues/189)) ([#1493](https://github.com/NonoHM/budgetpilot/issues/1493)) ([c181b7d](https://github.com/NonoHM/budgetpilot/commit/c181b7d03f44be28565e1138e2dd99a4a28c59f8))
* **budgets:** carry a category's unspent balance to next month ([#1456](https://github.com/NonoHM/budgetpilot/issues/1456)) ([#1494](https://github.com/NonoHM/budgetpilot/issues/1494)) ([5f77b87](https://github.com/NonoHM/budgetpilot/commit/5f77b87a3beeb3314d7b2498afb59c653060f469))
* **budgets:** say the spent figure covers the budgeted categories ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1545](https://github.com/NonoHM/budgetpilot/issues/1545)) ([026f385](https://github.com/NonoHM/budgetpilot/commit/026f385d0260598897c39fe78df32cd256c9b589))
* **categories:** lead with the action and put the type beside its count at 390 ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1544](https://github.com/NonoHM/budgetpilot/issues/1544)) ([0de12fd](https://github.com/NonoHM/budgetpilot/commit/0de12fd5bbc50a157842b07ffdf27807beda9a1e))
* **dashboard:** lead with the balance and what needs review ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1519](https://github.com/NonoHM/budgetpilot/issues/1519)) ([dc9a7a3](https://github.com/NonoHM/budgetpilot/commit/dc9a7a3287249a6195c40177017672416c16ef2c))
* **db:** drop the two ignored AI preference columns ([#1195](https://github.com/NonoHM/budgetpilot/issues/1195)) ([#1583](https://github.com/NonoHM/budgetpilot/issues/1583)) ([714e809](https://github.com/NonoHM/budgetpilot/commit/714e809903dfd7989e3613ec4c46ba03b2d2c04a))
* **export:** add a currency column to the CSV export and read it back on import ([#1480](https://github.com/NonoHM/budgetpilot/issues/1480)) ([#1589](https://github.com/NonoHM/budgetpilot/issues/1589)) ([c90daad](https://github.com/NonoHM/budgetpilot/commit/c90daad78cb377c5d5e1085c37b8a0f810d09f11))
* **hooks:** let the agent hook accept gh project reads and roadmap item writes ([#1499](https://github.com/NonoHM/budgetpilot/issues/1499)) ([8e9a213](https://github.com/NonoHM/budgetpilot/commit/8e9a213d2b87c86b4baf0a80a6c852f18cfda7f9))
* **import:** a currency column with a header row, and the one reason in the headline ([#1454](https://github.com/NonoHM/budgetpilot/issues/1454)) ([#1594](https://github.com/NonoHM/budgetpilot/issues/1594)) ([6a99e47](https://github.com/NonoHM/budgetpilot/commit/6a99e47eed8bd00935dad3ca13b014a0bbadfc54))
* **import:** import a statement in any two-decimal ISO 4217 currency ([#1454](https://github.com/NonoHM/budgetpilot/issues/1454)) ([#1513](https://github.com/NonoHM/budgetpilot/issues/1513)) ([1fc1561](https://github.com/NonoHM/budgetpilot/commit/1fc156109fe6c15c00369ad37122bdc2ac60ecf2))
* **import:** read OFX/QFX, QIF and CAMT.053 statements ([#300](https://github.com/NonoHM/budgetpilot/issues/300)) ([#1466](https://github.com/NonoHM/budgetpilot/issues/1466)) ([a660d02](https://github.com/NonoHM/budgetpilot/commit/a660d0290b8e8a144d9390d41b1730f22372f746))
* **money:** a base currency per member, and an account in its own currency ([#1451](https://github.com/NonoHM/budgetpilot/issues/1451)) ([#1482](https://github.com/NonoHM/budgetpilot/issues/1482)) ([d5ae2fe](https://github.com/NonoHM/budgetpilot/commit/d5ae2febebc57305197b3ff9a630c724e0afd5ec))
* **money:** every total in the base currency, converted at each row's date ([#1453](https://github.com/NonoHM/budgetpilot/issues/1453)) ([#1496](https://github.com/NonoHM/budgetpilot/issues/1496)) ([c6e398a](https://github.com/NonoHM/budgetpilot/commit/c6e398ace2c68f820c386597872d8135120f21e5))
* **money:** read and total every amount by its currency and exponent ([#1451](https://github.com/NonoHM/budgetpilot/issues/1451)) ([#1475](https://github.com/NonoHM/budgetpilot/issues/1475)) ([cd9a96c](https://github.com/NonoHM/budgetpilot/commit/cd9a96ce549923fbe904b0fd8088d395a8841d6b))
* **money:** read every imported and synced amount at its currency's ISO 4217 exponent ([#1500](https://github.com/NonoHM/budgetpilot/issues/1500)) ([#1537](https://github.com/NonoHM/budgetpilot/issues/1537)) ([9b4cc94](https://github.com/NonoHM/budgetpilot/commit/9b4cc94ef14cf72648a346d878b8e0725d74c3ea))
* **money:** store exchange rates, ECB reference rates by default ([#1452](https://github.com/NonoHM/budgetpilot/issues/1452)) ([#1492](https://github.com/NonoHM/budgetpilot/issues/1492)) ([1dd686c](https://github.com/NonoHM/budgetpilot/commit/1dd686ca395fb53f3c20917ba3bdecf3652d87b1))
* **nav:** left column on desktop, Categories in the navigation ([#1468](https://github.com/NonoHM/budgetpilot/issues/1468)) ([9f8cc9a](https://github.com/NonoHM/budgetpilot/commit/9f8cc9a734fa48ea783a4e7f6578f1f257855eda))
* **net-worth:** edit and delete beside the account name at every width ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1551](https://github.com/NonoHM/budgetpilot/issues/1551)) ([4813f19](https://github.com/NonoHM/budgetpilot/commit/4813f197dd0ddb35e9256be80161e875722d2d67))
* **reports:** say the compared month in words, drop the lines that repeat ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1531](https://github.com/NonoHM/budgetpilot/issues/1531)) ([93d528a](https://github.com/NonoHM/budgetpilot/commit/93d528a5324c8fa392fd6bc397e9d76b6123c97c))
* **rules:** fold the predefined rules behind one switch ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1540](https://github.com/NonoHM/budgetpilot/issues/1540)) ([8f9b35b](https://github.com/NonoHM/budgetpilot/commit/8f9b35bd14a727a374ee17037eb2a5e4001f711a))
* **settings:** split Settings into three tabs ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1542](https://github.com/NonoHM/budgetpilot/issues/1542)) ([99fc88c](https://github.com/NonoHM/budgetpilot/commit/99fc88c0c7aacdf6093286d02abc26b2beed17b8))
* **transactions:** head each day at 390, repeat the pager under the list ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1550](https://github.com/NonoHM/budgetpilot/issues/1550)) ([4577154](https://github.com/NonoHM/budgetpilot/commit/4577154c194bc53312332d5161577847d5e8786f))
* **transfers:** link a transfer between two currencies ([#1455](https://github.com/NonoHM/budgetpilot/issues/1455)) ([#1506](https://github.com/NonoHM/budgetpilot/issues/1506)) ([3a06d7d](https://github.com/NonoHM/budgetpilot/commit/3a06d7d1ab9c2f52e02637c5f33fa4054e5a5aeb))
* **ui:** calmer errors placed beside their cause ([#1273](https://github.com/NonoHM/budgetpilot/issues/1273)) ([#1474](https://github.com/NonoHM/budgetpilot/issues/1474)) ([938cea1](https://github.com/NonoHM/budgetpilot/commit/938cea1651b16a53db0c09429f8bf51bc29397f0))
* **ui:** dark theme, chosen in Settings &gt; Appearance ([#1462](https://github.com/NonoHM/budgetpilot/issues/1462)) ([#1477](https://github.com/NonoHM/budgetpilot/issues/1477)) ([473a78a](https://github.com/NonoHM/budgetpilot/commit/473a78ae2ba0ee531d9ea43952c4e2b68cbb8a03))
* **ui:** named row actions, one Icon brick and the owner's screen review rules ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1555](https://github.com/NonoHM/budgetpilot/issues/1555)) ([8a7090e](https://github.com/NonoHM/budgetpilot/commit/8a7090ebd1af55b14f18669909b16544e7ce566e))
* **ui:** net worth periods as words, headline follows the curve ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1557](https://github.com/NonoHM/budgetpilot/issues/1557)) ([bbb74e1](https://github.com/NonoHM/budgetpilot/commit/bbb74e1e75150e2794959975bf06d815d3383aca))
* **ui:** one card menu, a taller net worth chart and a round add button ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1552](https://github.com/NonoHM/budgetpilot/issues/1552)) ([1f9c92f](https://github.com/NonoHM/budgetpilot/commit/1f9c92f95a1638ca13b84a3fefb0fb057904afb0))
* **ui:** one chevron back link everywhere a screen leads to its parent ([#1532](https://github.com/NonoHM/budgetpilot/issues/1532)) ([31241f9](https://github.com/NonoHM/budgetpilot/commit/31241f948ca71d050526e64001b9b2896975f423))
* **ui:** one shared table header across route tables ([#332](https://github.com/NonoHM/budgetpilot/issues/332)) ([#1556](https://github.com/NonoHM/budgetpilot/issues/1556)) ([46eaae6](https://github.com/NonoHM/budgetpilot/commit/46eaae606e03b77d1eb7c033bc51101f1994f50d))
* **ui:** wave 0 screens, one header-action rule and a quieter table head ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1558](https://github.com/NonoHM/budgetpilot/issues/1558)) ([7a4576a](https://github.com/NonoHM/budgetpilot/commit/7a4576a56a1c7b216a9ec65fcb17386b2d9ef9d8))
* **upcoming-bills:** badge only the exception ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1546](https://github.com/NonoHM/budgetpilot/issues/1546)) ([5d2f293](https://github.com/NonoHM/budgetpilot/commit/5d2f2935f5892aded5bdeb6c8c11d1cc0401d907))


### Bug Fixes

* **backup:** carry the member's base currency through export and restore ([#1483](https://github.com/NonoHM/budgetpilot/issues/1483)) ([#1576](https://github.com/NonoHM/budgetpilot/issues/1576)) ([035d9d1](https://github.com/NonoHM/budgetpilot/commit/035d9d1e5e00a4ff64b9975d445fc6e843e341ed))
* **backup:** refuse a backup the validator raises on, never a 500 ([#1608](https://github.com/NonoHM/budgetpilot/issues/1608)) ([#1609](https://github.com/NonoHM/budgetpilot/issues/1609)) ([7167c10](https://github.com/NonoHM/budgetpilot/commit/7167c10958fb2c6f9707a034a0d7c175c9b0f3e1))
* **backup:** refuse a restored currency pair off the ISO 4217 table unless at the legacy exponent 2 ([#1479](https://github.com/NonoHM/budgetpilot/issues/1479)) ([#1588](https://github.com/NonoHM/budgetpilot/issues/1588)) ([37d9d22](https://github.com/NonoHM/budgetpilot/commit/37d9d22b9ef6c8df97fcbfa69838abdf896ada33))
* **bank-sync:** name the account and the next step for rows in another currency ([#1538](https://github.com/NonoHM/budgetpilot/issues/1538)) ([5873809](https://github.com/NonoHM/budgetpilot/commit/58738099056518b270454d317eae82e458d18381)), closes [#1502](https://github.com/NonoHM/budgetpilot/issues/1502)
* **export:** keep a row's own nature apart from its category's on a CSV round trip ([#1603](https://github.com/NonoHM/budgetpilot/issues/1603)) ([#1605](https://github.com/NonoHM/budgetpilot/issues/1605)) ([34fb461](https://github.com/NonoHM/budgetpilot/commit/34fb4614aae39ded907447e12f5a125fbd714f11))
* **import:** ask an unnamed currency column on the auto path ([#1591](https://github.com/NonoHM/budgetpilot/issues/1591)) ([#1600](https://github.com/NonoHM/budgetpilot/issues/1600)) ([7c51af3](https://github.com/NonoHM/budgetpilot/commit/7c51af3b01f2edcd855e3892bc31a1bc2d789710))
* **import:** ask before filing a statement that names its account into an unnamed one ([#1578](https://github.com/NonoHM/budgetpilot/issues/1578)) ([#1597](https://github.com/NonoHM/budgetpilot/issues/1597)) ([bc180d4](https://github.com/NonoHM/budgetpilot/commit/bc180d4926ec9e1487e36da6372c7e4464967514))
* **import:** create the new account in the file's currency on the account question ([#1560](https://github.com/NonoHM/budgetpilot/issues/1560)) ([#1574](https://github.com/NonoHM/budgetpilot/issues/1574)) ([f517e90](https://github.com/NonoHM/budgetpilot/commit/f517e900559fbfb7cee42b9a0186de0ca38afe74))
* **import:** drop the parse's cross-currency debit and credit sums ([#1587](https://github.com/NonoHM/budgetpilot/issues/1587)) ([#1604](https://github.com/NonoHM/budgetpilot/issues/1604)) ([d3cea5a](https://github.com/NonoHM/budgetpilot/commit/d3cea5aec67fdbde51083bfc7c11dadfe963e692))
* **import:** lead to an account in the statement's currency ([#1534](https://github.com/NonoHM/budgetpilot/issues/1534)) ([f279030](https://github.com/NonoHM/budgetpilot/commit/f27903035e4afd028267f35634a77bc231d4767d)), closes [#1508](https://github.com/NonoHM/budgetpilot/issues/1508) [#1509](https://github.com/NonoHM/budgetpilot/issues/1509) [#1510](https://github.com/NonoHM/budgetpilot/issues/1510) [#1511](https://github.com/NonoHM/budgetpilot/issues/1511)
* **import:** strip trailing zeros of amounts in linear time ([#1568](https://github.com/NonoHM/budgetpilot/issues/1568)) ([#1570](https://github.com/NonoHM/budgetpilot/issues/1570)) ([8f59b35](https://github.com/NonoHM/budgetpilot/commit/8f59b351c351f3493cc9acfbd7d506e2ccf805d9))
* **money:** keep old-base budgets and the manual bucket in reach after a base change ([#1478](https://github.com/NonoHM/budgetpilot/issues/1478), [#1495](https://github.com/NonoHM/budgetpilot/issues/1495)) ([#1607](https://github.com/NonoHM/budgetpilot/issues/1607)) ([254e331](https://github.com/NonoHM/budgetpilot/commit/254e3316bc97d019c38577722111315bd5b13abd))
* **money:** refuse a typed balance whose separator is neither a decimal nor a grouping ([#1559](https://github.com/NonoHM/budgetpilot/issues/1559)) ([#1567](https://github.com/NonoHM/budgetpilot/issues/1567)) ([7611db5](https://github.com/NonoHM/budgetpilot/commit/7611db59c001726b9c24d83dddcc3667ec315cc7))
* **net-worth:** count the accounts the curve leaves out ([#1470](https://github.com/NonoHM/budgetpilot/issues/1470)) ([#1577](https://github.com/NonoHM/budgetpilot/issues/1577)) ([b72e116](https://github.com/NonoHM/budgetpilot/commit/b72e116d26b2732210324e8f39298f961b84c56d))
* **net-worth:** readable extremes and 24 px point targets at 390 ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295)) ([#1549](https://github.com/NonoHM/budgetpilot/issues/1549)) ([fae69b6](https://github.com/NonoHM/budgetpilot/commit/fae69b639b8a92bb3373bb733108e6f490f5a677))
* **rates:** search rates by halves on the rates screen and transfer proposals ([#1569](https://github.com/NonoHM/budgetpilot/issues/1569)) ([#1571](https://github.com/NonoHM/budgetpilot/issues/1571)) ([5c1f005](https://github.com/NonoHM/budgetpilot/commit/5c1f005aa4533e5585f5609808edb0d65038f113))
* **rates:** start a typed rate at the oldest row still waiting for one ([#1517](https://github.com/NonoHM/budgetpilot/issues/1517)) ([47b36ac](https://github.com/NonoHM/budgetpilot/commit/47b36ac0e207e0c2a4250245974937cefdd7ae17))
* **reports:** leave a row marked « Transfer » out of income and expenses ([#1580](https://github.com/NonoHM/budgetpilot/issues/1580)) ([#1602](https://github.com/NonoHM/budgetpilot/issues/1602)) ([f52700c](https://github.com/NonoHM/budgetpilot/commit/f52700ce6d0c3e674448f110f3e2f6e3d9325ae4))
* **totals:** never add two currencies into one figure ([#313](https://github.com/NonoHM/budgetpilot/issues/313)) ([#1469](https://github.com/NonoHM/budgetpilot/issues/1469)) ([501449b](https://github.com/NonoHM/budgetpilot/commit/501449ba96c42509bd378a62d6b9d1f848121dd5))
* **transactions:** keep the detail panel on-screen beside the nav column ([#1514](https://github.com/NonoHM/budgetpilot/issues/1514)) ([#1590](https://github.com/NonoHM/budgetpilot/issues/1590)) ([25fe238](https://github.com/NonoHM/budgetpilot/commit/25fe238b7a4e9a85188d25ae14c37719c2a57ac8))
* **ui:** lead with the left-out line when nothing counts in the base currency ([#1481](https://github.com/NonoHM/budgetpilot/issues/1481)) ([#1599](https://github.com/NonoHM/budgetpilot/issues/1599)) ([10a1f17](https://github.com/NonoHM/budgetpilot/commit/10a1f177b85156e819154b31b72820a0f38b474c))


### Build and packaging

* **deps:** refresh dependencies and action pins before 1.5 ([#1606](https://github.com/NonoHM/budgetpilot/issues/1606)) ([606fcb3](https://github.com/NonoHM/budgetpilot/commit/606fcb3fa5b0fb0174b40d8dfae83f2ee320de28))


### Documentation

* **audit:** interface audit at 390 and 1280, EN and FR ([#1295](https://github.com/NonoHM/budgetpilot/issues/1295) W0-1) ([#1463](https://github.com/NonoHM/budgetpilot/issues/1463)) ([e70b438](https://github.com/NonoHM/budgetpilot/commit/e70b438701f584c1f57f876fd02e87dbe7458415))
* describe 1.5 as it ships, and recapture every doc screenshot ([#1595](https://github.com/NonoHM/budgetpilot/issues/1595)) ([09f90dc](https://github.com/NonoHM/budgetpilot/commit/09f90dc8bb0aa8017a8c5426277aac4407307032))
* **readme:** refresh for 1.4 with a shorter, modern layout ([#1461](https://github.com/NonoHM/budgetpilot/issues/1461)) ([9aca386](https://github.com/NonoHM/budgetpilot/commit/9aca386a6130b3dc43bbcc0d2639e659546321de))


### Maintenance

* **scan:** baseline the contributor noreply address GitHub wrote on the squash of [#1292](https://github.com/NonoHM/budgetpilot/issues/1292) ([#1449](https://github.com/NonoHM/budgetpilot/issues/1449)) ([3c38de4](https://github.com/NonoHM/budgetpilot/commit/3c38de4f636cf982304969e08a55fb5414d2dba7))

## [1.4.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v1.3.0...budgetpilot-v1.4.0) (2026-12-03)


### Features

* **ai:** measure what a reader fills after rules and history, with an embedding reader ([#1015](https://github.com/NonoHM/budgetpilot/issues/1015)) ([#1356](https://github.com/NonoHM/budgetpilot/issues/1356)) ([0fb290a](https://github.com/NonoHM/budgetpilot/commit/0fb290a5e0c4183139e9a2db98bb9caa1494e382))
* **brand:** the folded-ribbon mark, every icon from one source ([#1224](https://github.com/NonoHM/budgetpilot/issues/1224)) ([5311805](https://github.com/NonoHM/budgetpilot/commit/53118058398969155cdc6373e912363d62b76954))
* **categorization:** propose from labels like the ones the member filed ([#1016](https://github.com/NonoHM/budgetpilot/issues/1016)) ([#1359](https://github.com/NonoHM/budgetpilot/issues/1359)) ([ddbdd11](https://github.com/NonoHM/budgetpilot/commit/ddbdd11e417a304562832cd8e637b34c8b8c2b36))
* **dashboard:** a budget alert lists the three expenses that drove it ([#1021](https://github.com/NonoHM/budgetpilot/issues/1021)) ([#1361](https://github.com/NonoHM/budgetpilot/issues/1361)) ([836dc6b](https://github.com/NonoHM/budgetpilot/commit/836dc6bfefd9e0771e1894ff5fa1b6669e0dc062))
* **dashboard:** the Insights card names a recurring charge seen at a new amount ([#1021](https://github.com/NonoHM/budgetpilot/issues/1021)) ([#1366](https://github.com/NonoHM/budgetpilot/issues/1366)) ([9677f30](https://github.com/NonoHM/budgetpilot/commit/9677f303bef6079ce3166b9fc69aa68124c7261c))
* **dashboard:** the unusual-spending line compares with a typical month of the last three ([#1021](https://github.com/NonoHM/budgetpilot/issues/1021)) ([#1362](https://github.com/NonoHM/budgetpilot/issues/1362)) ([53292cc](https://github.com/NonoHM/budgetpilot/commit/53292cca47a66c4a590c50d216a47df301a36556))
* **import:** « Change how amounts are read » lands on the sign question with the answer in force ([#1305](https://github.com/NonoHM/budgetpilot/issues/1305), [#1302](https://github.com/NonoHM/budgetpilot/issues/1302)) ([#1314](https://github.com/NonoHM/budgetpilot/issues/1314)) ([1924ae9](https://github.com/NonoHM/budgetpilot/commit/1924ae9c1311a92389771c8a47235344e40dee3a))
* **import:** ask the account as the step on the currency refusal ([#1376](https://github.com/NonoHM/budgetpilot/issues/1376)) ([#1386](https://github.com/NonoHM/budgetpilot/issues/1386)) ([f1e99b7](https://github.com/NonoHM/budgetpilot/commit/f1e99b70be1bbb241b47928d0f99ea79b1571b80))
* **import:** ask the account on /import as the full-screen step ([#1369](https://github.com/NonoHM/budgetpilot/issues/1369)) ([#1377](https://github.com/NonoHM/budgetpilot/issues/1377)) ([42d301f](https://github.com/NonoHM/budgetpilot/commit/42d301f7857c0990d037967602554bfe812f091b))
* **import:** ask the date order with nothing pre-selected, and name the cell that proves it ([#1207](https://github.com/NonoHM/budgetpilot/issues/1207)) ([#1368](https://github.com/NonoHM/budgetpilot/issues/1368)) ([4b47b6d](https://github.com/NonoHM/budgetpilot/commit/4b47b6d397730c22c5508c1c8810264c68dd973a))
* **import:** ask the statement's account as a full-screen step, and say what the file lacks ([#1290](https://github.com/NonoHM/budgetpilot/issues/1290)) ([#1372](https://github.com/NonoHM/budgetpilot/issues/1372)) ([e1d2493](https://github.com/NonoHM/budgetpilot/commit/e1d2493103a572c381c9d7a9da232d8ac187ecba))
* **import:** ask which way unsigned amounts go, on a full-screen step ([#1207](https://github.com/NonoHM/budgetpilot/issues/1207)) ([#1298](https://github.com/NonoHM/budgetpilot/issues/1298)) ([9b4daf1](https://github.com/NonoHM/budgetpilot/commit/9b4daf1a8303e927314f25e35e9709457b69acef))
* **import:** prefill the only account when every column is named ([#1370](https://github.com/NonoHM/budgetpilot/issues/1370)) ([#1381](https://github.com/NonoHM/budgetpilot/issues/1381)) ([6159457](https://github.com/NonoHM/budgetpilot/commit/61594572987826c1f046673d6a6b4c20973af9f2))
* **import:** propose the account the file name names ([#1208](https://github.com/NonoHM/budgetpilot/issues/1208)) ([#1397](https://github.com/NonoHM/budgetpilot/issues/1397)) ([020e075](https://github.com/NonoHM/budgetpilot/commit/020e075c686aa0a2e54bc3a6e8d0c4a2f74daaf0))
* **import:** propose the columns a file proves on the designation screen ([#1201](https://github.com/NonoHM/budgetpilot/issues/1201)) ([ff0f525](https://github.com/NonoHM/budgetpilot/commit/ff0f525fde17a16e86bfc2b13d958c07547c701f))
* **import:** remember the sign answer with the column mapping and its account ([#1307](https://github.com/NonoHM/budgetpilot/issues/1307)) ([ddff9a3](https://github.com/NonoHM/budgetpilot/commit/ddff9a36b80bb4e003960a76629fb760d014204d))
* **import:** say which layer produced each prefilled column, and store it ([#1207](https://github.com/NonoHM/budgetpilot/issues/1207)) ([#1277](https://github.com/NonoHM/budgetpilot/issues/1277)) ([25cadfe](https://github.com/NonoHM/budgetpilot/commit/25cadfe13a690578e2dfde56e0319a5adc2d1f3e))
* **reports:** income against expenses for each of the last 12 months ([#418](https://github.com/NonoHM/budgetpilot/issues/418)) ([#1346](https://github.com/NonoHM/budgetpilot/issues/1346)) ([e0b40cb](https://github.com/NonoHM/budgetpilot/commit/e0b40cb7094b4d4fc746081b4853742759983a71))
* **reports:** where the period's money came from and went, as a Sankey ([#190](https://github.com/NonoHM/budgetpilot/issues/190)) ([#1348](https://github.com/NonoHM/budgetpilot/issues/1348)) ([2ac044f](https://github.com/NonoHM/budgetpilot/commit/2ac044f7f741523bbb56fadd2135eea3b9c9e9a3))
* **settings:** an Appearance section with the primary action in lime or black ([#1237](https://github.com/NonoHM/budgetpilot/issues/1237)) ([#1404](https://github.com/NonoHM/budgetpilot/issues/1404)) ([221efb0](https://github.com/NonoHM/budgetpilot/commit/221efb07ad5a0f9eb8de1e2b5a165ca01300c87a))
* **transactions:** accept every proposal the page shows, with an exact undo ([#1230](https://github.com/NonoHM/budgetpilot/issues/1230)) ([#1243](https://github.com/NonoHM/budgetpilot/issues/1243)) ([ebc9a0c](https://github.com/NonoHM/budgetpilot/commit/ebc9a0c673149547a8803015250966ceb322094b))
* **transactions:** propose a category from the member's own history ([#1014](https://github.com/NonoHM/budgetpilot/issues/1014)) ([#1236](https://github.com/NonoHM/budgetpilot/issues/1236)) ([3abb6e0](https://github.com/NonoHM/budgetpilot/commit/3abb6e0211b7647bdf903e7ca01f2ee897d92b89))
* **transactions:** propose and store transfer pairs between a member's own accounts ([#1222](https://github.com/NonoHM/budgetpilot/issues/1222)) ([410bfb2](https://github.com/NonoHM/budgetpilot/commit/410bfb2be0de2bd49f67960f09f6e40f0c26462b))
* **transactions:** record who set a transaction's category ([#1229](https://github.com/NonoHM/budgetpilot/issues/1229)) ([db6eb46](https://github.com/NonoHM/budgetpilot/commit/db6eb46ac95a197c0bc02ab635f9fe13e4ad3acc)), closes [#1013](https://github.com/NonoHM/budgetpilot/issues/1013)
* **ui:** the primary action takes the brand lime, one per screen ([#1223](https://github.com/NonoHM/budgetpilot/issues/1223)) ([#1393](https://github.com/NonoHM/budgetpilot/issues/1393)) ([b91db09](https://github.com/NonoHM/budgetpilot/commit/b91db09732c8a214fd0ae4f9a62f071a502d3175))


### Bug Fixes

* **backup:** refuse a restored column mapping wider than any import ([#1430](https://github.com/NonoHM/budgetpilot/issues/1430)) ([#1440](https://github.com/NonoHM/budgetpilot/issues/1440)) ([fac8dc1](https://github.com/NonoHM/budgetpilot/commit/fac8dc1e1b566f425890c273d1e9249ba5951865))
* **backup:** restore an archived account archived, and keep a renamed bank account's name ([#1187](https://github.com/NonoHM/budgetpilot/issues/1187)) ([c07ef52](https://github.com/NonoHM/budgetpilot/commit/c07ef52208607c1f23e7fe9c293c7e5d648d04f3))
* **bills:** settle an occurrence with its on-time charge at a changed amount ([#1394](https://github.com/NonoHM/budgetpilot/issues/1394)) ([3b44c85](https://github.com/NonoHM/budgetpilot/commit/3b44c856e99e75c5177fbc728d1b1aa619327ada))
* **build:** resolve the inlang plugin locally and fail on an empty catalogue ([#1401](https://github.com/NonoHM/budgetpilot/issues/1401)) ([#1416](https://github.com/NonoHM/budgetpilot/issues/1416)) ([e187736](https://github.com/NonoHM/budgetpilot/commit/e187736bc6a60cd13cd408859cad1cceaf24ea0e))
* **dashboard:** badge a linked transfer leg in recent transactions ([#1226](https://github.com/NonoHM/budgetpilot/issues/1226)) ([#1387](https://github.com/NonoHM/budgetpilot/issues/1387)) ([2c84055](https://github.com/NonoHM/budgetpilot/commit/2c840550652ce57bcc0598f7240178b892b3661b))
* **deps:** bump bits-ui from 2.20.1 to 2.20.2 in the npm-runtime group ([#1214](https://github.com/NonoHM/budgetpilot/issues/1214)) ([546b8d8](https://github.com/NonoHM/budgetpilot/commit/546b8d89e1b8aa81c8fbc8fa79e876b5fda76fab))
* **deps:** bump bits-ui from 2.21.0 to 2.22.0 in the npm-runtime group ([#1374](https://github.com/NonoHM/budgetpilot/issues/1374)) ([443217c](https://github.com/NonoHM/budgetpilot/commit/443217c2ce19ca10c97bab31c473a35690f8d2f8))
* **deps:** bump jose from 6.2.15 to 6.2.16 in the npm-runtime group ([#1331](https://github.com/NonoHM/budgetpilot/issues/1331)) ([789593e](https://github.com/NonoHM/budgetpilot/commit/789593ee058eb5439fda38e65f43a08d4f95533d))
* **deps:** bump the npm-runtime group across 1 directory with 3 updates ([#1340](https://github.com/NonoHM/budgetpilot/issues/1340)) ([68c90ad](https://github.com/NonoHM/budgetpilot/commit/68c90ad04193d63a96d23aae6256f23a06daf616))
* **deps:** bump the npm-runtime group across 1 directory with 4 updates ([#1327](https://github.com/NonoHM/budgetpilot/issues/1327)) ([1676d95](https://github.com/NonoHM/budgetpilot/commit/1676d95ef9748b19f0d6ea58653c9dc227aedcf3))
* **deps:** move the runtime image to a distroless digest carrying the zlib fix ([#1322](https://github.com/NonoHM/budgetpilot/issues/1322)) ([95dddaf](https://github.com/NonoHM/budgetpilot/commit/95dddaf91cf94936ce750224ca8fabd5858f1df5))
* **deps:** move to SvelteKit 3.4.1 and adapter-node 6.0.6 ([#1352](https://github.com/NonoHM/budgetpilot/issues/1352)) ([83487cf](https://github.com/NonoHM/budgetpilot/commit/83487cf62d3babee87d033a211ec0ec2ff74abc5))
* **deps:** override cross-spawn to 7.1 in the runtime image ([#1378](https://github.com/NonoHM/budgetpilot/issues/1378)) ([4b7eb7d](https://github.com/NonoHM/budgetpilot/commit/4b7eb7d6afad6e3c213aafc2470e035e8809f9d3))
* **deps:** refresh dependencies to their latest stable versions before 1.4 ([#1446](https://github.com/NonoHM/budgetpilot/issues/1446)) ([7bdb19a](https://github.com/NonoHM/budgetpilot/commit/7bdb19a0484c406f5ca54fec1d77162a1781147d))
* **deps:** take effect 3.22.1 and the distroless digest carrying libzstd1 deb13u1 ([#1342](https://github.com/NonoHM/budgetpilot/issues/1342)) ([3cf24ec](https://github.com/NonoHM/budgetpilot/commit/3cf24ec043cf7c2949119b9f763307277813c18b))
* **docs:** capture every documentation screenshot in one run on a fresh demo instance ([#1392](https://github.com/NonoHM/budgetpilot/issues/1392)) ([#1402](https://github.com/NonoHM/budgetpilot/issues/1402)) ([2077961](https://github.com/NonoHM/budgetpilot/commit/207796159ade8a83ad7fb55e59e08a63a0498f66))
* **import:** accept Unicode minus, parentheses and trailing minus amounts ([#1292](https://github.com/NonoHM/budgetpilot/issues/1292)) ([414d5dc](https://github.com/NonoHM/budgetpilot/commit/414d5dc9795b82815b066067624f5dc9d0852e46))
* **import:** bind an account-column answer to the column it answers ([#1255](https://github.com/NonoHM/budgetpilot/issues/1255)) ([#1261](https://github.com/NonoHM/budgetpilot/issues/1261)) ([91bd72e](https://github.com/NonoHM/budgetpilot/commit/91bd72efbcd6cc3677133a53991e06c7b9c6a359))
* **import:** keep each sign-step sample amount on one line beside a long label ([#1312](https://github.com/NonoHM/budgetpilot/issues/1312)) ([bca2d00](https://github.com/NonoHM/budgetpilot/commit/bca2d000171f01b29c188ce4ee5ee8c4692a5724))
* **import:** key a headerless file's columns by position, not by line 1 text ([#1218](https://github.com/NonoHM/budgetpilot/issues/1218)) ([a30a7b4](https://github.com/NonoHM/budgetpilot/commit/a30a7b482c258da8490e03796cf7a6fe337ba922))
* **import:** let a headerless file declare its currency through a column ([#1213](https://github.com/NonoHM/budgetpilot/issues/1213)) ([#1266](https://github.com/NonoHM/budgetpilot/issues/1266)) ([6f054e5](https://github.com/NonoHM/budgetpilot/commit/6f054e59f0eb588e68ddd2fec8a216ae6061038c))
* **import:** read a blank account cell as a row without a value ([#1252](https://github.com/NonoHM/budgetpilot/issues/1252)) ([#1257](https://github.com/NonoHM/budgetpilot/issues/1257)) ([2493848](https://github.com/NonoHM/budgetpilot/commit/2493848703a52ec1f80aefd3cde68eed178f419d))
* **import:** read line 1 as the file shows it, and the account prefill under the same answer ([#1217](https://github.com/NonoHM/budgetpilot/issues/1217)) ([#1274](https://github.com/NonoHM/budgetpilot/issues/1274)) ([0d5420b](https://github.com/NonoHM/budgetpilot/commit/0d5420b85979df842834831afad9a7978c82f69f))
* **import:** read line 1 of a headerless file as evidence about its account ([#1253](https://github.com/NonoHM/budgetpilot/issues/1253)) ([5ea050c](https://github.com/NonoHM/budgetpilot/commit/5ea050c0b71cf167f07a1266209f5e0bcdeff7e0))
* **import:** refuse a negative Banque Populaire credit instead of storing it as income ([#1321](https://github.com/NonoHM/budgetpilot/issues/1321)) ([1f48978](https://github.com/NonoHM/budgetpilot/commit/1f48978d1c1bc5ead91f2bb6e21ea78dee785c2b)), closes [#1319](https://github.com/NonoHM/budgetpilot/issues/1319)
* **import:** refuse a statement whose signs and direction column disagree ([#1323](https://github.com/NonoHM/budgetpilot/issues/1323)) ([#1335](https://github.com/NonoHM/budgetpilot/issues/1335)) ([7b74dc0](https://github.com/NonoHM/budgetpilot/commit/7b74dc01a209e3f3224dfa7e8f8f702f8021dcfc))
* **import:** refuse an unanswered ambiguous date column on the designation door ([#1210](https://github.com/NonoHM/budgetpilot/issues/1210)) ([2b3fa67](https://github.com/NonoHM/budgetpilot/commit/2b3fa67428e6abccf89ed2715772166ef2aa884e))
* **import:** say only what the member can check under a prefilled column ([#1278](https://github.com/NonoHM/budgetpilot/issues/1278)) ([#1282](https://github.com/NonoHM/budgetpilot/issues/1282)) ([75c24ac](https://github.com/NonoHM/budgetpilot/commit/75c24ac5262b61ed864b75be9727b663afa830de))
* **import:** withdraw the account a currency refusal names ([#1380](https://github.com/NonoHM/budgetpilot/issues/1380)) ([#1382](https://github.com/NonoHM/budgetpilot/issues/1382)) ([da5d625](https://github.com/NonoHM/budgetpilot/commit/da5d6253e132bc657f8f8e781990ab6527386a14))
* **reports:** count every spending category in the donut and name the remainder ([#1408](https://github.com/NonoHM/budgetpilot/issues/1408)) ([#1418](https://github.com/NonoHM/budgetpilot/issues/1418)) ([07c1218](https://github.com/NonoHM/budgetpilot/commit/07c12182a9c3cc07f8277eee03f7ced9ae318f4b))
* **reports:** draw all thirteen months at 390 px and never repeat an axis amount ([#1420](https://github.com/NonoHM/budgetpilot/issues/1420)) ([#1428](https://github.com/NonoHM/budgetpilot/issues/1428)) ([48db5eb](https://github.com/NonoHM/budgetpilot/commit/48db5eb3c1d6f5d0e7231a4943696e499271460b))
* **reports:** leave confirmed transfer pairs out of income and expenses ([#1227](https://github.com/NonoHM/budgetpilot/issues/1227)) ([70deefe](https://github.com/NonoHM/budgetpilot/commit/70deefe090a54ef792627e652fd609e39d457ed3))
* **security:** refuse anonymous request bodies over 16 KiB before any action reads them ([#1434](https://github.com/NonoHM/budgetpilot/issues/1434)) ([#1441](https://github.com/NonoHM/budgetpilot/issues/1441)) ([be2eb10](https://github.com/NonoHM/budgetpilot/commit/be2eb103273ecea8bc6df08f33e72a230d9bc1d5))
* **transactions:** refuse a single accept on a row changed since the page loaded ([#1247](https://github.com/NonoHM/budgetpilot/issues/1247)) ([68be57e](https://github.com/NonoHM/budgetpilot/commit/68be57e04f0b18a43cebf3cf878b7a97746ffd8f))
* **transactions:** the Income and Expenses filters list rows by their kind, not the stored type ([#1354](https://github.com/NonoHM/budgetpilot/issues/1354)) ([e0d28ea](https://github.com/NonoHM/budgetpilot/commit/e0d28ea0700bfd76e09f38c4d08df1082aaa65f1))


### Behaviour and internals

* **db:** ignore the two retired AI columns in the client and keep them for rollback ([#1196](https://github.com/NonoHM/budgetpilot/issues/1196)) ([d08b007](https://github.com/NonoHM/budgetpilot/commit/d08b007475ad2492bf9555c7b6963d2280087930))


### Documentation

* **dashboard:** describe the period panel instead of Custom and OK ([#1403](https://github.com/NonoHM/budgetpilot/issues/1403)) ([b3c12b1](https://github.com/NonoHM/budgetpilot/commit/b3c12b10ad0b5e44c4e02defa6aba89620f7cd8e)), closes [#1400](https://github.com/NonoHM/budgetpilot/issues/1400)
* record the product and the incumbent design system in PRODUCT.md and DESIGN.md ([#1198](https://github.com/NonoHM/budgetpilot/issues/1198)) ([0b32285](https://github.com/NonoHM/budgetpilot/commit/0b3228593acab9ee2bc52f17cdaab6f0bf2b96bc))
* **rules:** one design skill per job, and a critique before every screen PR ([#1278](https://github.com/NonoHM/budgetpilot/issues/1278)) ([#1279](https://github.com/NonoHM/budgetpilot/issues/1279)) ([dfd4ba7](https://github.com/NonoHM/budgetpilot/commit/dfd4ba734adc4817e4d7d8efcfce08c5cd8bb021))


### Maintenance

* **deps-dev:** bump the npm-dev group across 1 directory with 7 updates ([#1324](https://github.com/NonoHM/budgetpilot/issues/1324)) ([9cf2507](https://github.com/NonoHM/budgetpilot/commit/9cf250749f1f5a817e65f7b7533c81a3678c8b58))
* **deps-dev:** bump the npm-lint-tooling group across 1 directory with 2 updates ([#1326](https://github.com/NonoHM/budgetpilot/issues/1326)) ([a3bd096](https://github.com/NonoHM/budgetpilot/commit/a3bd096efc417bc2aa98c70c1b0066385eccf236))
* **deps-dev:** bump the npm-vitest group across 1 directory with 2 updates ([#1330](https://github.com/NonoHM/budgetpilot/issues/1330)) ([651d1f5](https://github.com/NonoHM/budgetpilot/commit/651d1f51c36b060940e6cd67d770d27dfe784775))
* **deps-dev:** bump the npm-vitest group across 1 directory with 2 updates ([#1373](https://github.com/NonoHM/budgetpilot/issues/1373)) ([304c3ed](https://github.com/NonoHM/budgetpilot/commit/304c3ed16bc509fb2722a32cb57c9066fd441d55))

## [1.3.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v1.2.0...budgetpilot-v1.3.0) (2026-10-30)


### Features

* **admin:** halt every member's AI inference at once from /admin, and resume only with the password ([#986](https://github.com/NonoHM/budgetpilot/issues/986)) ([#1035](https://github.com/NonoHM/budgetpilot/issues/1035)) ([d66449f](https://github.com/NonoHM/budgetpilot/commit/d66449fb8eb11072b2bd70b99893726a585892a6))
* **ai:** qualify the AI model on a real model and a hostile one, and default to phi4-mini ([#971](https://github.com/NonoHM/budgetpilot/issues/971)) ([#992](https://github.com/NonoHM/budgetpilot/issues/992)) ([5318c64](https://github.com/NonoHM/budgetpilot/commit/5318c641088884024494f49793766c2e85318416))
* **ai:** the model picks statement kinds, the app checks each fact and the card writes every sentence ([#996](https://github.com/NonoHM/budgetpilot/issues/996)) ([#1008](https://github.com/NonoHM/budgetpilot/issues/1008)) ([a4f3f2c](https://github.com/NonoHM/budgetpilot/commit/a4f3f2c0951bafd59adede3e1b03ffabdebdc367))
* **ai:** the model states no figure; the app attaches its own, and the card says what it dropped ([#969](https://github.com/NonoHM/budgetpilot/issues/969), [#831](https://github.com/NonoHM/budgetpilot/issues/831)) ([#1001](https://github.com/NonoHM/budgetpilot/issues/1001)) ([f4051f6](https://github.com/NonoHM/budgetpilot/commit/f4051f6ecc01282ecdcd84f5cf45e7a5c38b8fe6))
* **auth:** end a session unused for 7 days, stored so an ended session never comes back ([#221](https://github.com/NonoHM/budgetpilot/issues/221)) ([#924](https://github.com/NonoHM/budgetpilot/issues/924)) ([d1a8bc1](https://github.com/NonoHM/budgetpilot/commit/d1a8bc1f722bfa90df162de76333f50f752a339e))
* **auth:** mark a refused sign-in so a proxy can ban the address, with fail2ban, CrowdSec and Wazuh recipes ([#876](https://github.com/NonoHM/budgetpilot/issues/876)) ([#956](https://github.com/NonoHM/budgetpilot/issues/956)) ([afef6af](https://github.com/NonoHM/budgetpilot/commit/afef6af91d5ec65c7ee2abf9e9059e627518bdef))
* **compose:** an opt-in overlay that takes Ollama off the internet once models are pulled ([#1024](https://github.com/NonoHM/budgetpilot/issues/1024)) ([#1029](https://github.com/NonoHM/budgetpilot/issues/1029)) ([db579d4](https://github.com/NonoHM/budgetpilot/commit/db579d45b7637e22380798722d69664ed8522658))
* **config:** one registry for every setting, refused rather than clamped when out of range ([e3fd193](https://github.com/NonoHM/budgetpilot/commit/e3fd1934692baaca1c384658068cd34daedb0550)), closes [#754](https://github.com/NonoHM/budgetpilot/issues/754)
* **config:** one registry for every setting, refused rather than clamped when out of range ([#915](https://github.com/NonoHM/budgetpilot/issues/915)) ([e3fd193](https://github.com/NonoHM/budgetpilot/commit/e3fd1934692baaca1c384658068cd34daedb0550))
* **logging:** a command that turns a log pseudonym back into its account or address ([#942](https://github.com/NonoHM/budgetpilot/issues/942)) ([#961](https://github.com/NonoHM/budgetpilot/issues/961)) ([2e3344a](https://github.com/NonoHM/budgetpilot/commit/2e3344ac5e7f31c30ebb3beaf81a013581fcaec3))
* **logging:** log control-bypass refusals: import, bank-connection and sync limits, refused redirects ([#250](https://github.com/NonoHM/budgetpilot/issues/250)) ([#1078](https://github.com/NonoHM/budgetpilot/issues/1078)) ([0477456](https://github.com/NonoHM/budgetpilot/commit/0477456505243586c17832d577bf1aa319e23a45))
* **logging:** log every authentication outcome, client and account as keyed hashes (L3, part of [#250](https://github.com/NonoHM/budgetpilot/issues/250), [#936](https://github.com/NonoHM/budgetpilot/issues/936)) ([#943](https://github.com/NonoHM/budgetpilot/issues/943)) ([61c175c](https://github.com/NonoHM/budgetpilot/commit/61c175c765b09ee1f415529fb98b84016f878fa7))
* **logging:** log every deletion, both exports and refused backup files ([#250](https://github.com/NonoHM/budgetpilot/issues/250)) ([#1084](https://github.com/NonoHM/budgetpilot/issues/1084)) ([c9fd466](https://github.com/NonoHM/budgetpilot/commit/c9fd4667a9157879ec3fc3d0ced96c413cd2dfee))
* **logging:** log refused references, admin-only refusals and admin actions (L4a, part of [#250](https://github.com/NonoHM/budgetpilot/issues/250)) ([#1048](https://github.com/NonoHM/budgetpilot/issues/1048)) ([3c61685](https://github.com/NonoHM/budgetpilot/commit/3c61685a75f99710688768f60d28a7643745b255))
* **logging:** one typed JSON line per event, the log's foundation (part of [#250](https://github.com/NonoHM/budgetpilot/issues/250)) ([#871](https://github.com/NonoHM/budgetpilot/issues/871)) ([b3f841f](https://github.com/NonoHM/budgetpilot/commit/b3f841f3c9562885598cd6152cb9cc0ff659b4b0))
* **logging:** optional signed checkpoints that make an edited log copy detectable ([#875](https://github.com/NonoHM/budgetpilot/issues/875)) ([#1117](https://github.com/NonoHM/budgetpilot/issues/1117)) ([9152fbc](https://github.com/NonoHM/budgetpilot/commit/9152fbc38266c5dfd76bfd6bbe664c20c42aeec8))
* **security:** read secrets from files named by &lt;NAME&gt;_FILE ([#1111](https://github.com/NonoHM/budgetpilot/issues/1111)) ([7e08c5a](https://github.com/NonoHM/budgetpilot/commit/7e08c5a9cb0e7f538dbfcb73404752118a784481))


### Bug Fixes

* **ai:** a dashboard load starts no generation; advice is admitted, bounded and cancellable ([#535](https://github.com/NonoHM/budgetpilot/issues/535)) ([#985](https://github.com/NonoHM/budgetpilot/issues/985)) ([001d655](https://github.com/NonoHM/budgetpilot/commit/001d6557738f13f1fd973eccc7ce87dad233189e))
* **ai:** read the model host within a bound, name the model by digest, warn about a remote host ([#967](https://github.com/NonoHM/budgetpilot/issues/967)) ([#1033](https://github.com/NonoHM/budgetpilot/issues/1033)) ([24f22db](https://github.com/NonoHM/budgetpilot/commit/24f22dbe9a2a0a7884f807ad5c0158f799ca2157))
* **auth:** a recovery code turns two-factor off, so an owner without their authenticator has a way out ([#886](https://github.com/NonoHM/budgetpilot/issues/886)) ([#1124](https://github.com/NonoHM/budgetpilot/issues/1124)) ([0d665b2](https://github.com/NonoHM/budgetpilot/commit/0d665b21d7c83deb0d14ba91bd349b8369f66fff))
* **auth:** accept a TOTP code once, on every route that asks for one ([#897](https://github.com/NonoHM/budgetpilot/issues/897)) ([8e0e5f4](https://github.com/NonoHM/budgetpilot/commit/8e0e5f4d2e04586c83443fac2d94eceb26d48658))
* **auth:** an unreadable second factor says so, and turns off with a recovery code ([#904](https://github.com/NonoHM/budgetpilot/issues/904)) ([#947](https://github.com/NonoHM/budgetpilot/issues/947)) ([9520db3](https://github.com/NonoHM/budgetpilot/commit/9520db325e022c000aff8376ec45fa37d45a011e))
* **auth:** count an IPv6 client by its /56 in the per-address limits ([#931](https://github.com/NonoHM/budgetpilot/issues/931)) ([26a8418](https://github.com/NonoHM/budgetpilot/commit/26a8418de9550424dece70c60f9a6aa794cf3285))
* **auth:** count re-authentication per session, so a stolen session cannot lock its owner out ([#888](https://github.com/NonoHM/budgetpilot/issues/888)) ([17e7ef6](https://github.com/NonoHM/budgetpilot/commit/17e7ef6a028e213f38bb9d52abff73ffa378d26d))
* **auth:** count sign-in attempts as one decision, and codes per account ([#1165](https://github.com/NonoHM/budgetpilot/issues/1165)) ([86e60a3](https://github.com/NonoHM/budgetpilot/commit/86e60a391f2af806d34112384087a3c151d75257))
* **auth:** end a sign-in waiting at the code step with the password, and refuse a password step a change superseded ([#923](https://github.com/NonoHM/budgetpilot/issues/923)) ([#925](https://github.com/NonoHM/budgetpilot/issues/925)) ([0a0956e](https://github.com/NonoHM/budgetpilot/commit/0a0956e3f140aca096e6921f0da65b292f2be317))
* **auth:** keep the search out of the sign-in redirect, and the query string out of the example access log ([#908](https://github.com/NonoHM/budgetpilot/issues/908)) ([06c8352](https://github.com/NonoHM/budgetpilot/commit/06c8352280600b4254033e65048ebbd711c20fc9))
* **auth:** one re-authentication path, now on revoke, restore and the admin actions ([#884](https://github.com/NonoHM/budgetpilot/issues/884)) ([d69155c](https://github.com/NonoHM/budgetpilot/commit/d69155cbb64e501d057ad59c681437617114ee81))
* **auth:** rotate the session token with every re-authenticated change ([#890](https://github.com/NonoHM/budgetpilot/issues/890)) ([35d69cd](https://github.com/NonoHM/budgetpilot/commit/35d69cd514f82c2018b49253aa760ef794962ec3))
* **auth:** send a visitor only to an internal path after signing in ([#844](https://github.com/NonoHM/budgetpilot/issues/844)) ([9b97366](https://github.com/NonoHM/budgetpilot/commit/9b97366c561680e0b2db88a31f1d7a83b3050a27))
* **auth:** sign in only under the stored spelling of an email, so no other spelling escapes the account's counter ([#1171](https://github.com/NonoHM/budgetpilot/issues/1171)) ([799e606](https://github.com/NonoHM/budgetpilot/commit/799e60679274b12dfe7b96340cc7cce556983d14))
* **auth:** the re-authentication refusal tells the owner to log out if the attempts were not theirs ([#885](https://github.com/NonoHM/budgetpilot/issues/885)) ([#1120](https://github.com/NonoHM/budgetpilot/issues/1120)) ([621bb83](https://github.com/NonoHM/budgetpilot/commit/621bb8366ecd26033d1f2a6f52b0595283c7db37))
* **auth:** turning two-factor on or off ends every other session ([#949](https://github.com/NonoHM/budgetpilot/issues/949)) ([#953](https://github.com/NonoHM/budgetpilot/issues/953)) ([a5b9e11](https://github.com/NonoHM/budgetpilot/commit/a5b9e1193b49ba8988d07e1cd76649f6302823fd))
* **backup:** a restore keeps two same-named accounts apart, each with its own currency and links ([#1090](https://github.com/NonoHM/budgetpilot/issues/1090)) ([#1107](https://github.com/NonoHM/budgetpilot/issues/1107)) ([c42afba](https://github.com/NonoHM/budgetpilot/commit/c42afbac0627c0631714eb39e1591cfbf2c78205))
* **backup:** carry a category rule's regex mode, pack key and priority through a restore ([#1182](https://github.com/NonoHM/budgetpilot/issues/1182)) ([e8da4ad](https://github.com/NonoHM/budgetpilot/commit/e8da4adb9e5c51d35435a2c4a2e19f1089b7c3c9))
* **ci:** run TruffleHog over the published text without a token, so the daily scan scans ([#916](https://github.com/NonoHM/budgetpilot/issues/916)) ([35b8598](https://github.com/NonoHM/budgetpilot/commit/35b85986a787f57345040a4ad2120a01922a7c8e))
* **compose:** run the AI overlay's Ollama unprivileged, bounded, and reachable from no other container ([#821](https://github.com/NonoHM/budgetpilot/issues/821)) ([#1028](https://github.com/NonoHM/budgetpilot/issues/1028)) ([6db97df](https://github.com/NonoHM/budgetpilot/commit/6db97dfef58588b81639aa5427708dfdacee8c8b))
* **database:** every reader in the image opens the file boot adopted ([#957](https://github.com/NonoHM/budgetpilot/issues/957)) ([#960](https://github.com/NonoHM/budgetpilot/issues/960)) ([5d8a906](https://github.com/NonoHM/budgetpilot/commit/5d8a906f4c0cf6677dbf9920c2603173e791edf2))
* **database:** keep a query made outside an open SQLite transaction out of it ([#895](https://github.com/NonoHM/budgetpilot/issues/895)) ([ca0ddcd](https://github.com/NonoHM/budgetpilot/commit/ca0ddcd93584dcfbc60d2cc293b23e9025446e9f))
* **deploy:** keep personal data out of the Caddy and PostgreSQL logs ([#865](https://github.com/NonoHM/budgetpilot/issues/865)) ([f8355cc](https://github.com/NonoHM/budgetpilot/commit/f8355cc1ddb66011ace570d667a27d8ca34f5197))
* **deploy:** stop the AI overlay's Ollama calling ollama.com on its own ([#863](https://github.com/NonoHM/budgetpilot/issues/863)) ([74a425c](https://github.com/NonoHM/budgetpilot/commit/74a425cb4dbbea08ab272ba09cbbe2bbb8290213)), closes [#862](https://github.com/NonoHM/budgetpilot/issues/862)
* **deps:** bits-ui 2.20.0, jose 6.2.13, re2js 2.9.0, zod 4.6.7 ([#1149](https://github.com/NonoHM/budgetpilot/issues/1149)) ([07b6238](https://github.com/NonoHM/budgetpilot/commit/07b62388b201e6f22b0f936f70873a91a464b378))
* **deps:** bump bits-ui from 2.20.0 to 2.20.1 in the npm-runtime group ([#1151](https://github.com/NonoHM/budgetpilot/issues/1151)) ([f7d36d3](https://github.com/NonoHM/budgetpilot/commit/f7d36d330391218efa210566823db92f785a22cc))
* **deps:** bump Node to 24.22.1, a security release ([#1108](https://github.com/NonoHM/budgetpilot/issues/1108)) ([e76d7b3](https://github.com/NonoHM/budgetpilot/commit/e76d7b319231e46470f7467885d39c94057058a0))
* **deps:** bump re2js to 2.8.7 for GHSA-gg6h-894w-4m9c ([#1121](https://github.com/NonoHM/budgetpilot/issues/1121)) ([b7b0fd4](https://github.com/NonoHM/budgetpilot/commit/b7b0fd44d62540b6be70e968e83e5e7218e264ec))
* **deps:** bump the npm-prisma group with 5 updates ([#1064](https://github.com/NonoHM/budgetpilot/issues/1064)) ([51c2f74](https://github.com/NonoHM/budgetpilot/commit/51c2f747f4de005587acf7b24a5f3710ab023bab))
* **deps:** bump the npm-runtime group with 3 updates ([#1050](https://github.com/NonoHM/budgetpilot/issues/1050)) ([10e8fef](https://github.com/NonoHM/budgetpilot/commit/10e8fef260dfd3550cf2e94d508be1285c0e663e))
* **deps:** bump zod from 4.6.5 to 4.6.6 in the npm-runtime group ([#1055](https://github.com/NonoHM/budgetpilot/issues/1055)) ([4e806ef](https://github.com/NonoHM/budgetpilot/commit/4e806ef3e485064c1faefe11b6636a0b6958ac58))
* **deps:** devalue 5.9.4 and a distroless base with OpenSSL 3.5.7-1~deb13u3 ([#858](https://github.com/NonoHM/budgetpilot/issues/858)) ([eec21f7](https://github.com/NonoHM/budgetpilot/commit/eec21f791190b9c961bb11d64531bb39f41a808f))
* **deps:** fast-uri 3.1.9 in the image, vitest 5.0.5, postcss-selector-parser patched ([#1144](https://github.com/NonoHM/budgetpilot/issues/1144)) ([0dfb890](https://github.com/NonoHM/budgetpilot/commit/0dfb8903a415fb4edf425f638662fa4d84b9e5a2))
* **deps:** force mariadb 3.5.4 so the image stops shipping three HIGH CVEs ([#950](https://github.com/NonoHM/budgetpilot/issues/950)) ([eb0d843](https://github.com/NonoHM/budgetpilot/commit/eb0d843bfc6d1bc2a76fb4924fb4ca5281eb8cd6))
* **deps:** source-map-js 1.2.2 for CVE-2026-93749 ([#896](https://github.com/NonoHM/budgetpilot/issues/896)) ([33ba7b0](https://github.com/NonoHM/budgetpilot/commit/33ba7b0b901fec6699da09c101cb0c1ed4e19950))
* **docs:** the .env block never overwrites or empties an existing .env, and upgrading never regenerates it ([#903](https://github.com/NonoHM/budgetpilot/issues/903)) ([98672d6](https://github.com/NonoHM/budgetpilot/commit/98672d63fdcc12e62b35ca341ba78540a30e23d5))
* **import:** a second bank account whose name only MySQL's collation matches gets its own bucket ([#1104](https://github.com/NonoHM/budgetpilot/issues/1104)) ([#1132](https://github.com/NonoHM/budgetpilot/issues/1132)) ([e5111dd](https://github.com/NonoHM/budgetpilot/commit/e5111ddf7aa352de810f5a7bbf49ba0120d889e1))
* **insights:** clean every label before the model, and say what it receives ([#819](https://github.com/NonoHM/budgetpilot/issues/819), [#851](https://github.com/NonoHM/budgetpilot/issues/851)) ([#966](https://github.com/NonoHM/budgetpilot/issues/966)) ([16b3c2c](https://github.com/NonoHM/budgetpilot/commit/16b3c2c5ad90742d3c32889c9a0339a69b01e7d5))
* **logging:** a bank connection, its renewal, each bank sync and the startup session step write a log line ([#1087](https://github.com/NonoHM/budgetpilot/issues/1087)) ([#1133](https://github.com/NonoHM/budgetpilot/issues/1133)) ([6d65c4e](https://github.com/NonoHM/budgetpilot/commit/6d65c4e0595fd5ac55101f6801630003d37c1179))
* **logging:** each record a member creates, and each file import, writes a log line ([#1087](https://github.com/NonoHM/budgetpilot/issues/1087)) ([#1135](https://github.com/NonoHM/budgetpilot/issues/1135)) ([c7f7d8b](https://github.com/NonoHM/budgetpilot/commit/c7f7d8ba2a34ff79beea0795f1894ba2d6854b3c))
* **logging:** one client, one log pseudonym, and a subnet label for the subscriber the limiter counts ([#869](https://github.com/NonoHM/budgetpilot/issues/869)) ([#937](https://github.com/NonoHM/budgetpilot/issues/937)) ([d203f46](https://github.com/NonoHM/budgetpilot/commit/d203f468552121dde4203e8f1ee85c035d8f3ba3))
* **logging:** unexpected errors never print their message or stack ([#847](https://github.com/NonoHM/budgetpilot/issues/847)) ([7d33fe7](https://github.com/NonoHM/budgetpilot/commit/7d33fe7a7540805e9691f34eb502ba0894920d5b))
* **logging:** write the open flood summaries when the server stops ([#866](https://github.com/NonoHM/budgetpilot/issues/866), [#1085](https://github.com/NonoHM/budgetpilot/issues/1085)) ([#1097](https://github.com/NonoHM/budgetpilot/issues/1097)) ([d0f18e6](https://github.com/NonoHM/budgetpilot/commit/d0f18e6b6d199257b347196e95408fb3d2ce7508))
* **naming:** the name-key merge keeps what the losing account carried, and never merges keyed pairs ([#1095](https://github.com/NonoHM/budgetpilot/issues/1095)) ([4fb08df](https://github.com/NonoHM/budgetpilot/commit/4fb08dfa6d046641df3659b7e0de97ee0a738cb6))
* **net:** read a forwarded hop written with its port, and stop at one that names no address ([#926](https://github.com/NonoHM/budgetpilot/issues/926)) ([bbf8fd1](https://github.com/NonoHM/budgetpilot/commit/bbf8fd1c9aba11b523fea19907c9923c8e3c4283))
* **scripts:** ensure-ollama follows no redirect, caps the model list, and never pulls on a list it cannot read ([#994](https://github.com/NonoHM/budgetpilot/issues/994)) ([#1039](https://github.com/NonoHM/budgetpilot/issues/1039)) ([ecba2d4](https://github.com/NonoHM/budgetpilot/commit/ecba2d4445bb7d342f67fc76ec9046d99e67441f))
* **security:** bound a user regex by its compiled size, and compile it once per pass ([#1175](https://github.com/NonoHM/budgetpilot/issues/1175)) ([3a54760](https://github.com/NonoHM/budgetpilot/commit/3a54760015fef9649f7bf181912a0acf8cffa3fa))
* **security:** build the invitation link on the configured origin, never the request ([#1153](https://github.com/NonoHM/budgetpilot/issues/1153)) ([26105f0](https://github.com/NonoHM/budgetpilot/commit/26105f0fbe2b014f3299a2b9e3ac7dfff9b72c0c))
* **security:** guard a formula wherever a reader starts a cell inside an exported field ([#1169](https://github.com/NonoHM/budgetpilot/issues/1169)) ([3f0c32e](https://github.com/NonoHM/budgetpilot/commit/3f0c32ea1e00dd4542dd12d4fc405bbeabb996a7))
* **security:** hand the xlsx parser only the parts the expansion bound measured ([#1166](https://github.com/NonoHM/budgetpilot/issues/1166)) ([cc5f220](https://github.com/NonoHM/budgetpilot/commit/cc5f220c9659cb03fb89a2b10d6536ac9e65a507))
* **security:** keep SvelteKit 2's two advisories unreachable while kit 3 is held ([#1148](https://github.com/NonoHM/budgetpilot/issues/1148)) ([#1150](https://github.com/NonoHM/budgetpilot/issues/1150)) ([8da6066](https://github.com/NonoHM/budgetpilot/commit/8da6066e1efab10d82f604c621e50244f6a27550))
* **security:** the agent hook refuses privileged GitHub writes, including through a shell's stdin ([#973](https://github.com/NonoHM/budgetpilot/issues/973)) ([#984](https://github.com/NonoHM/budgetpilot/issues/984)) ([e21c012](https://github.com/NonoHM/budgetpilot/commit/e21c012cf2e0a14fb68a378f8eec2fbdca273863))
* **settings:** the two-factor dialogs say that the other sessions will be logged out ([#951](https://github.com/NonoHM/budgetpilot/issues/951)) ([#1127](https://github.com/NonoHM/budgetpilot/issues/1127)) ([ad73c95](https://github.com/NonoHM/budgetpilot/commit/ad73c95d2a5ad7868c04c1e34b9f0ca9667a8feb))
* **setup:** write .env readable by its owner only, and warn at startup when it is not ([#906](https://github.com/NonoHM/budgetpilot/issues/906)) ([97f848e](https://github.com/NonoHM/budgetpilot/commit/97f848e1dde54f9c5a103e2018619ac318a00a40))


### Behaviour and internals

* **ai:** remove the dashboard AI tips' model path; the connection stays with no caller ([#1010](https://github.com/NonoHM/budgetpilot/issues/1010)) ([#1020](https://github.com/NonoHM/budgetpilot/issues/1020)) ([39e56b7](https://github.com/NonoHM/budgetpilot/commit/39e56b76c012e7c7265fe3aa7e1dbe5ca8be65a2))


### Documentation

* **ai:** resolve the AISVS judgment calls and make every ANSSI verdict agree with its rows ([#1010](https://github.com/NonoHM/budgetpilot/issues/1010)) ([#1023](https://github.com/NonoHM/budgetpilot/issues/1023)) ([c7557b8](https://github.com/NonoHM/budgetpilot/commit/c7557b8902f921a2207f2a60ad0ef25941c67bc8))
* **cite:** register the Unicode standards and the papers of the literature pass ([#1002](https://github.com/NonoHM/budgetpilot/issues/1002)) ([5899344](https://github.com/NonoHM/budgetpilot/commit/58993449bf34f1618dbc6d5c815eeb949d4e8caa))
* classify every stored column and transmitted field into five protection levels ([#857](https://github.com/NonoHM/budgetpilot/issues/857)) ([424d24b](https://github.com/NonoHM/budgetpilot/commit/424d24ba83613232f6046e0ac2b96583f812ed93))
* **logging:** guides, every field, what to do (part of [#250](https://github.com/NonoHM/budgetpilot/issues/250)) ([#874](https://github.com/NonoHM/budgetpilot/issues/874)) ([f627102](https://github.com/NonoHM/budgetpilot/commit/f627102cd1db64c3429a36ff45e36a5c74216fdb))
* make the 1.3.0 upgrade notes and the export re-import limit match the image ([#1184](https://github.com/NonoHM/budgetpilot/issues/1184)) ([935b28e](https://github.com/NonoHM/budgetpilot/commit/935b28ee1ed8348805b825df530103d0423b68c6))
* **ops:** apply an edited .env with up -d, and Ollama steps a careful operator cannot get wrong ([#1031](https://github.com/NonoHM/budgetpilot/issues/1031)) ([be39121](https://github.com/NonoHM/budgetpilot/commit/be39121670f95fd39ebb25ac30e33ef1dd6a3d30))
* **ops:** name every Compose file once, in .env, so an upgrade keeps its overlays ([#1030](https://github.com/NonoHM/budgetpilot/issues/1030)) ([#1043](https://github.com/NonoHM/budgetpilot/issues/1043)) ([356917d](https://github.com/NonoHM/budgetpilot/commit/356917dca860dea4649c209555f2d6eef399783b))
* **readme:** one screenshot at the top, and the Scorecard caveat on the page that explains the badges ([#1141](https://github.com/NonoHM/budgetpilot/issues/1141)) ([aac57da](https://github.com/NonoHM/budgetpilot/commit/aac57da902704e4f29f109e43144bb765e87f3dc))
* record the secret-file form in AGENTS.md, the ASVS deltas, .env.example and the provider page ([#1112](https://github.com/NonoHM/budgetpilot/issues/1112)) ([63a94f7](https://github.com/NonoHM/budgetpilot/commit/63a94f78d01e69417a038f77b424865bd09f1c0f))
* **references:** track the OWASP LLM Top 10 2025 and ANSSI-PA-102 beside AISVS for the AI path ([#872](https://github.com/NonoHM/budgetpilot/issues/872)) ([79f08ac](https://github.com/NonoHM/budgetpilot/commit/79f08acf7657714182afb2487b14cb05fd41247a))
* **security:** map the AI path against OWASP AISVS 1.0, recounted by a gate ([#536](https://github.com/NonoHM/budgetpilot/issues/536)) ([#979](https://github.com/NonoHM/budgetpilot/issues/979)) ([78c2a1f](https://github.com/NonoHM/budgetpilot/commit/78c2a1fb212079fb6d1881e3ccd58b098ec17c49))
* track the ASVS 5.0.0 and AISVS 1.0 texts so a citation resolves from a clone ([#601](https://github.com/NonoHM/budgetpilot/issues/601)) ([#860](https://github.com/NonoHM/budgetpilot/issues/860)) ([768b0f1](https://github.com/NonoHM/budgetpilot/commit/768b0f1e8acf04830348e7c4b350977e858451f2))


### Maintenance

* **agents:** check a design against the leading reference method before code ([#1076](https://github.com/NonoHM/budgetpilot/issues/1076)) ([7ba2c82](https://github.com/NonoHM/budgetpilot/commit/7ba2c820b6b48093335ad3ec3e9a34ee934fe5e8))
* **agents:** check every changed doc sentence against Diátaxis, Google and Microsoft ([#1079](https://github.com/NonoHM/budgetpilot/issues/1079)) ([2dcb8bc](https://github.com/NonoHM/budgetpilot/commit/2dcb8bc02bdcc94b6d32dfef6cf1bd445193a6d3))
* **agents:** re-sync the six older agents with the tiers and the tree ([#1075](https://github.com/NonoHM/budgetpilot/issues/1075)) ([25cdd18](https://github.com/NonoHM/budgetpilot/commit/25cdd18ac6da998d0e4c59ac45d80cdc4283c562))
* **agents:** the contradiction pass works a premise tree, and a reviewer's clean verdict says what it read ([#1071](https://github.com/NonoHM/budgetpilot/issues/1071)) ([a4b0df1](https://github.com/NonoHM/budgetpilot/commit/a4b0df1b679ef8af9f77cf4be4c3b356177f5b19))
* **claude:** the working method as project skills, a contradiction-pass agent, and measured rules ([#814](https://github.com/NonoHM/budgetpilot/issues/814)) ([14dc8ed](https://github.com/NonoHM/budgetpilot/commit/14dc8ed64b285cae3fdbda2625948fd2a2b47e31))
* **deps-dev:** bump the dev tooling to the newest releases in range ([#1145](https://github.com/NonoHM/budgetpilot/issues/1145)) ([1e19672](https://github.com/NonoHM/budgetpilot/commit/1e196727f4efa350176c7ad8b091441efa050fc8))
* **deps-dev:** bump the npm-dev group across 1 directory with 3 updates ([#1051](https://github.com/NonoHM/budgetpilot/issues/1051)) ([9dcabb7](https://github.com/NonoHM/budgetpilot/commit/9dcabb7a2260cf42c99ac711d4598b1ebd0ee3d7))
* **deps-dev:** bump the npm-vitest group across 1 directory with 2 updates ([#1052](https://github.com/NonoHM/budgetpilot/issues/1052)) ([2eeaa2b](https://github.com/NonoHM/budgetpilot/commit/2eeaa2bf8cedfaeb1c48d9cd37e6f3e5a6f82bcc))
* **deps-dev:** bump vite ([#1061](https://github.com/NonoHM/budgetpilot/issues/1061)) ([071b46a](https://github.com/NonoHM/budgetpilot/commit/071b46acb1292bfb876471f1d6298a8b7ff2c2db))
* **skills:** ship carries the working order, start-session shows the right block ([#1066](https://github.com/NonoHM/budgetpilot/issues/1066)) ([24afe98](https://github.com/NonoHM/budgetpilot/commit/24afe98139c89197a51bd7c5e31ecb297046bb90))

## [1.2.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v1.1.1...budgetpilot-v1.2.0) (2026-09-30)


### Features

* **config:** read the import rate limit from IMPORT_RATE_LIMIT_MAX_ATTEMPTS ([#711](https://github.com/NonoHM/budgetpilot/issues/711)) ([eecd085](https://github.com/NonoHM/budgetpilot/commit/eecd085cc33c96194dba4e89be95add0f9fa0a1d))
* **import:** a way forward from the currency refusal ([#762](https://github.com/NonoHM/budgetpilot/issues/762)) ([7ac5a96](https://github.com/NonoHM/budgetpilot/commit/7ac5a9699d073699dcd90cb0090fe9a08e1aa585))
* **import:** the import remembers which account a statement goes to, visibly and revocably ([#787](https://github.com/NonoHM/budgetpilot/issues/787)) ([4bfae18](https://github.com/NonoHM/budgetpilot/commit/4bfae183bdfb0a98ecda5cf0fdd2d8d5c9118cdb))


### Bug Fixes

* a year the engines cannot store faithfully is refused on the row ([#758](https://github.com/NonoHM/budgetpilot/issues/758)) ([#770](https://github.com/NonoHM/budgetpilot/issues/770)) ([04099cf](https://github.com/NonoHM/budgetpilot/commit/04099cf3849e40ef9a33e88e24923b66d0c1d1d5))
* **bank-sync:** a failed bank sync never skips the days it did not fetch ([#771](https://github.com/NonoHM/budgetpilot/issues/771)) ([a36d3df](https://github.com/NonoHM/budgetpilot/commit/a36d3df9258788eebf1673ca61cd6a2c18d7c918))
* **deps:** bump fast-uri from 3.1.7 to 3.1.8 (GHSA-hrr3-gc8f-f4qj) ([c861f73](https://github.com/NonoHM/budgetpilot/commit/c861f73a28f5d47b7af2867ae705ab8cc35c5b6d))
* **deps:** bump the distroless base image to bb6b03d (libc6 CVE-2026-5450, CVE-2026-5928) ([b5118f4](https://github.com/NonoHM/budgetpilot/commit/b5118f43f6a6747d4f26cf9dba66c962fce46aa9))
* **import:** a refusal names no bank it has nothing to do with, and says what it knows ([#764](https://github.com/NonoHM/budgetpilot/issues/764)) ([3227338](https://github.com/NonoHM/budgetpilot/commit/3227338c7e2caac302a8bd34758ee2516d75fcad))
* **import:** ask each /import question once per file, and bind every answer to that file ([#718](https://github.com/NonoHM/budgetpilot/issues/718)) ([6c947df](https://github.com/NonoHM/budgetpilot/commit/6c947dfd0c5b1e44950bb822ee4294c2e165e7f9))
* **import:** finish the date-reading question: short columns, the confirmed name, the way back (D5, 3 of 5) ([#704](https://github.com/NonoHM/budgetpilot/issues/704)) ([dec8772](https://github.com/NonoHM/budgetpilot/commit/dec877273b6c2b30532da4e32072099680dab0dc))
* **import:** make every per-row designation fact follow the « Première ligne » switch ([#747](https://github.com/NonoHM/budgetpilot/issues/747)) ([65d22df](https://github.com/NonoHM/budgetpilot/commit/65d22df64779acb075bac3711f87fefc3d921e06))
* **import:** name a reading card's non-date cell instead of leaving an empty slot ([#705](https://github.com/NonoHM/budgetpilot/issues/705)) ([#726](https://github.com/NonoHM/budgetpilot/issues/726)) ([b282e3d](https://github.com/NonoHM/budgetpilot/commit/b282e3dd7062f0845cfa38a5fb4a67c4d2d4642d))
* **import:** never read a counterparty account column as the statement's own account ([#725](https://github.com/NonoHM/budgetpilot/issues/725)) ([67877af](https://github.com/NonoHM/budgetpilot/commit/67877afb069127a8556a04ad9efcfc76fa5fa62b))
* **import:** one answer to whether a designation can help a file ([#756](https://github.com/NonoHM/budgetpilot/issues/756)) ([06cd8e1](https://github.com/NonoHM/budgetpilot/commit/06cd8e1f2647457db9dfd5a8551a66acdb8908da)), closes [#351](https://github.com/NonoHM/budgetpilot/issues/351) [#628](https://github.com/NonoHM/budgetpilot/issues/628) [#712](https://github.com/NonoHM/budgetpilot/issues/712)
* **import:** point the reading question at the column its evidence came from ([#739](https://github.com/NonoHM/budgetpilot/issues/739)) ([aed4d03](https://github.com/NonoHM/budgetpilot/commit/aed4d03962b18c115bbc08f55529a181405a3fd3))
* **import:** refuse a declared currency the destination account contradicts ([#600](https://github.com/NonoHM/budgetpilot/issues/600)) ([#742](https://github.com/NonoHM/budgetpilot/issues/742)) ([9cdb542](https://github.com/NonoHM/budgetpilot/commit/9cdb542e25056e504e7ae8e5d5f489aa7c38af30))
* **import:** speak the Date row's reading in lower case mid-sentence ([#728](https://github.com/NonoHM/budgetpilot/issues/728)) ([#730](https://github.com/NonoHM/budgetpilot/issues/730)) ([36067ce](https://github.com/NonoHM/budgetpilot/commit/36067cebb9e3e3d37ef28b6c14e4e3fac2ed7bd2))
* **import:** tell the user when the file's proof overrules their date answer ([#749](https://github.com/NonoHM/budgetpilot/issues/749)) ([d87e342](https://github.com/NonoHM/budgetpilot/commit/d87e342ee790e4f39db1cccb9c5445f11a327a08))
* **import:** the column door names file-scoped refusals ([#772](https://github.com/NonoHM/budgetpilot/issues/772)) ([5039858](https://github.com/NonoHM/budgetpilot/commit/5039858d1015a5bb84773e470d68eccba40d9b20))
* **import:** the pending state on /import and on the designation screen ([#395](https://github.com/NonoHM/budgetpilot/issues/395)) ([#697](https://github.com/NonoHM/budgetpilot/issues/697)) ([d9185bf](https://github.com/NonoHM/budgetpilot/commit/d9185bfeae53ec27fad8212537221f4dad7e47f6))
* **import:** the write step owns its failures (D3) ([#766](https://github.com/NonoHM/budgetpilot/issues/766)) ([c6af921](https://github.com/NonoHM/budgetpilot/commit/c6af9211daa337b524e3384b61ab0bbc38cd88c8))


### Documentation

* **agents:** no private references in anything published, gated over tracked files ([#748](https://github.com/NonoHM/budgetpilot/issues/748)) ([0be808f](https://github.com/NonoHM/budgetpilot/commit/0be808f7ad7f7e7ee0a1a7ee0ce2103693a5a1a9))
* **import:** the designation screen's body budget, measured and corrected ([#729](https://github.com/NonoHM/budgetpilot/issues/729)) ([1612cbd](https://github.com/NonoHM/budgetpilot/commit/1612cbdfaac0706f06cd1265e9484945e292b13d))
* **readme:** correct what 1.2 made untrue, and keep volatile facts out ([#751](https://github.com/NonoHM/budgetpilot/issues/751)) ([57b2e4d](https://github.com/NonoHM/budgetpilot/commit/57b2e4d130cdb7e29f8fd2e8c6253f0e2e6ff121))
* records hygiene before 1.2 (H1) ([#690](https://github.com/NonoHM/budgetpilot/issues/690)) ([a512e64](https://github.com/NonoHM/budgetpilot/commit/a512e6461dcc35c9cdcbeb673e5bd02c3d4f4285))
* **referential:** record Planche 7f's superseded reading line, and make the reconciliation table the home for design corrections ([#688](https://github.com/NonoHM/budgetpilot/issues/688)) ([24ce1e7](https://github.com/NonoHM/budgetpilot/commit/24ce1e7e47c528cf70de294f973f7d08ee7d56cd))
* **referential:** register the eight components added since 2026-08-19 (C1) ([#706](https://github.com/NonoHM/budgetpilot/issues/706)) ([615ca2b](https://github.com/NonoHM/budgetpilot/commit/615ca2b697112810387c1b58cb8f4baa4b1972d0))
* **security:** name GitHub push protection among the guards ([#768](https://github.com/NonoHM/budgetpilot/issues/768)) ([cdec974](https://github.com/NonoHM/budgetpilot/commit/cdec97439ee9b3281a1e3da5067aaf9de5ee4343))
* the user pages say what 1.2 does ([#773](https://github.com/NonoHM/budgetpilot/issues/773)) ([555500a](https://github.com/NonoHM/budgetpilot/commit/555500a4f86dafccdefa1c1d20f3aad48cae68ba))
* **troubleshooting:** English is the default language, not French ([#776](https://github.com/NonoHM/budgetpilot/issues/776)) ([9cf67a6](https://github.com/NonoHM/budgetpilot/commit/9cf67a637624482e39dbed9ec94713df94207310))


### Maintenance

* bump brace-expansion from 5.0.9 to 5.0.12 ([#794](https://github.com/NonoHM/budgetpilot/issues/794)) ([49cab14](https://github.com/NonoHM/budgetpilot/commit/49cab143c67d7b9234ca91c082a4e8ef05248768))
* bump github/codeql-action/upload-sarif ([#810](https://github.com/NonoHM/budgetpilot/issues/810)) ([9228714](https://github.com/NonoHM/budgetpilot/commit/9228714f940f221fe7a7885a198d88108fb6f9fc))
* bump prettier from 3.9.8 to 3.9.9 in the npm-lint-tooling group ([#807](https://github.com/NonoHM/budgetpilot/issues/807)) ([5809255](https://github.com/NonoHM/budgetpilot/commit/58092555dd0cf1e665fb636ac65546e357c584ba))
* bump the npm-patch-minor group across 1 directory with 4 updates ([#809](https://github.com/NonoHM/budgetpilot/issues/809)) ([1b80346](https://github.com/NonoHM/budgetpilot/commit/1b80346dccdf7f9816f6384262185aac54513d2c))
* bump the npm-vitest group across 1 directory with 2 updates ([#808](https://github.com/NonoHM/budgetpilot/issues/808)) ([32f203e](https://github.com/NonoHM/budgetpilot/commit/32f203ecc8a2dc39e77491547338296095cd98af))
* bump typescript-eslint in the npm-lint-tooling group ([#723](https://github.com/NonoHM/budgetpilot/issues/723)) ([1042c35](https://github.com/NonoHM/budgetpilot/commit/1042c35fad79bee80a4ad15378692b889a63368d))

## [1.1.1](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v1.1.0...budgetpilot-v1.1.1) (2026-09-23)


### Bug Fixes

* **ci:** remove the expired-in-practice CVE-2026-14456 acknowledgement ([#665](https://github.com/NonoHM/budgetpilot/issues/665)) ([40797be](https://github.com/NonoHM/budgetpilot/commit/40797be4d36bfca29bf3c16d24df944620ad39fd)), closes [#579](https://github.com/NonoHM/budgetpilot/issues/579)
* **import:** ask the date reading on the auto path instead of defaulting silently ([#668](https://github.com/NonoHM/budgetpilot/issues/668)) ([3ad30fd](https://github.com/NonoHM/budgetpilot/commit/3ad30fdfe91a61ffcdd3087f59b9f85135740f84))
* **import:** re-import your own export lands back on the account it came from ([#674](https://github.com/NonoHM/budgetpilot/issues/674)) ([a282314](https://github.com/NonoHM/budgetpilot/commit/a282314b091de4f8b0c61e411f0802d83af4e205))
* **import:** refuse a control character in a label before it crashes the write ([#663](https://github.com/NonoHM/budgetpilot/issues/663)) ([9d069e6](https://github.com/NonoHM/budgetpilot/commit/9d069e65737ae4366a6558abee902bc8a1b5631d))
* **import:** refuse a control character in a label before it crashes the write ([#663](https://github.com/NonoHM/budgetpilot/issues/663)) ([9d069e6](https://github.com/NonoHM/budgetpilot/commit/9d069e65737ae4366a6558abee902bc8a1b5631d))
* **import:** refuse or ask before writing a file that names more than one account ([#672](https://github.com/NonoHM/budgetpilot/issues/672)) ([3923c82](https://github.com/NonoHM/budgetpilot/commit/3923c822335fd9b76d520598d3aabd7b2b23c02e))
* **test:** migrate to vitest 5 / vitest-browser-svelte 3's async render() ([#682](https://github.com/NonoHM/budgetpilot/issues/682)) ([df3c9aa](https://github.com/NonoHM/budgetpilot/commit/df3c9aabdd5878285c2fe90169e24125bc454788))


### Documentation

* calibrate the measurement that proves a fix, not only the gate ([#655](https://github.com/NonoHM/budgetpilot/issues/655)) ([28d6a9d](https://github.com/NonoHM/budgetpilot/commit/28d6a9d5d1397f3378853fc73ec92f78d47976d8))
* compress AGENTS.md and record the five missing assertion rules ([#658](https://github.com/NonoHM/budgetpilot/issues/658)) ([2ad98b3](https://github.com/NonoHM/budgetpilot/commit/2ad98b3d82c5d722aa0bb9977545f9a11164abeb))


### Maintenance

* bump distroless/nodejs24-debian13 from `774b7d0` to `7781e8b` ([#593](https://github.com/NonoHM/budgetpilot/issues/593)) ([9593963](https://github.com/NonoHM/budgetpilot/commit/9593963e2b2898524343eb47b9b79ecabf655806))
* bump the actions-patch-minor group across 1 directory with 3 updates ([#681](https://github.com/NonoHM/budgetpilot/issues/681)) ([4a1a31e](https://github.com/NonoHM/budgetpilot/commit/4a1a31e184e50f390fdb981f1ccc74c65feba9e3))
* bump the npm-lint-tooling group across 1 directory with 3 updates ([#656](https://github.com/NonoHM/budgetpilot/issues/656)) ([558b5c7](https://github.com/NonoHM/budgetpilot/commit/558b5c7929234cccc07970162c9b81ce6cd28aa4))
* bump the npm-lint-tooling group with 2 updates ([#678](https://github.com/NonoHM/budgetpilot/issues/678)) ([53b72d9](https://github.com/NonoHM/budgetpilot/commit/53b72d9ed1289cc4ebc7b29bb890814a5ee21249))
* bump the npm-patch-minor group with 4 updates ([#680](https://github.com/NonoHM/budgetpilot/issues/680)) ([93e44cd](https://github.com/NonoHM/budgetpilot/commit/93e44cd20f91b9dab503a89b64737e5b9a040e55))
* **deps:** bump Node to the 24.21.0 LTS patch, block the 25.x major ([#675](https://github.com/NonoHM/budgetpilot/issues/675)) ([65e242d](https://github.com/NonoHM/budgetpilot/commit/65e242dbef5282c59f37906b7899b68f3381c401))
* **deps:** group the vitest ecosystem so a major bump lands as one PR ([#677](https://github.com/NonoHM/budgetpilot/issues/677)) ([1622323](https://github.com/NonoHM/budgetpilot/commit/1622323168f9bc40b2d21338aa1623a3c1e5a927))

## [1.1.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v1.0.0...budgetpilot-v1.1.0) (2026-09-19)


### Features

* **import:** a file's date order becomes an input the parser honours ([#612](https://github.com/NonoHM/budgetpilot/issues/612)) ([784b7df](https://github.com/NonoHM/budgetpilot/commit/784b7df3db47eeff6223c0e8fb197aec1a2e84d4))
* **import:** derive a file's date order at the single door, from the column each profile declares ([#618](https://github.com/NonoHM/budgetpilot/issues/618)) ([464113c](https://github.com/NonoHM/budgetpilot/commit/464113c595029bb0db1f9bf8dfc6de0131595344))
* **import:** derive, disclose and store how a file's dates are read ([#637](https://github.com/NonoHM/budgetpilot/issues/637)) ([f66e449](https://github.com/NonoHM/budgetpilot/commit/f66e449bbe0e65413ceb9df0cbdc102ba5ba75de))
* **import:** thread the date reading a user answers into the parse and the key ([#649](https://github.com/NonoHM/budgetpilot/issues/649)) ([118d820](https://github.com/NonoHM/budgetpilot/commit/118d820fba46d8ab2bebabb299667564e96dc39d))


### Bug Fixes

* **csv:** test the first character a consumer sees, not the first code unit ([#654](https://github.com/NonoHM/budgetpilot/issues/654)) ([b9729c7](https://github.com/NonoHM/budgetpilot/commit/b9729c7d838de8f46dc5da1266c618c79d143618))
* **import:** bound a parsed file's dimensions at the read, and rate limit the import doors ([#604](https://github.com/NonoHM/budgetpilot/issues/604)) ([8b42eb4](https://github.com/NonoHM/budgetpilot/commit/8b42eb4ff61dee83a38937f3cb3d6185fb59f9e0))
* **reports:** apportion displayed shares so a printed set sums to 100 ([#585](https://github.com/NonoHM/budgetpilot/issues/585)) ([9b6ebcb](https://github.com/NonoHM/budgetpilot/commit/9b6ebcbe39172add99a0e61f4d49e56f46b97544))


### Documentation

* **audits:** the API decision stops citing a document nobody can open ([#577](https://github.com/NonoHM/budgetpilot/issues/577)) ([0e99cd7](https://github.com/NonoHM/budgetpilot/commit/0e99cd70afbf23b0e0f32881a6b0e990569b6d68))
* **research:** the literature behind the merchant index and the counterparty link ([#606](https://github.com/NonoHM/budgetpilot/issues/606)) ([af907d2](https://github.com/NonoHM/budgetpilot/commit/af907d28e092e7fec0a24eb951e1b44132935c6a))
* **research:** the perception evidence base leaves the tracker ([#578](https://github.com/NonoHM/budgetpilot/issues/578)) ([dd299c1](https://github.com/NonoHM/budgetpilot/commit/dd299c165db2d15df59c942d2acb7282d8cf5741))


### Maintenance

* bump devalue from 5.8.1 to 5.9.2 ([#644](https://github.com/NonoHM/budgetpilot/issues/644)) ([350c9c9](https://github.com/NonoHM/budgetpilot/commit/350c9c935d7074a9bb23c12fc80dfab4bc567dea))
* bump the npm-patch-minor group across 1 directory with 11 updates ([#642](https://github.com/NonoHM/budgetpilot/issues/642)) ([59dc431](https://github.com/NonoHM/budgetpilot/commit/59dc431f3f3d35cd69aa0b4d9c47cb5be906882b))

## [1.0.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.14.4...budgetpilot-v1.0.0) (2026-09-07)


### Features

* define the public interface at 1.0 ([#574](https://github.com/NonoHM/budgetpilot/issues/574)) ([612e1c5](https://github.com/NonoHM/budgetpilot/commit/612e1c558eb32cbb47eb5adcd454322a3c481b94))


### Maintenance

* bump the actions-patch-minor group with 2 updates ([#566](https://github.com/NonoHM/budgetpilot/issues/566)) ([bb2e43c](https://github.com/NonoHM/budgetpilot/commit/bb2e43ccbd29417710892ef21c6edda29ff04e60))
* bump the npm-patch-minor group across 1 directory with 3 updates ([#565](https://github.com/NonoHM/budgetpilot/issues/565)) ([41d0bc9](https://github.com/NonoHM/budgetpilot/commit/41d0bc930770a7eb4322ba0079770030706d2ca1))
* bump the npm-prisma group with 5 updates ([#564](https://github.com/NonoHM/budgetpilot/issues/564)) ([4de17dc](https://github.com/NonoHM/budgetpilot/commit/4de17dc41622dc883966ca6bab59d86d5921f9b4))

## [0.14.4](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.14.3...budgetpilot-v0.14.4) (2026-09-03)


### Bug Fixes

* **deps:** clear both blocking image CVEs, mysql2 by override and fast-uri by refresh ([#559](https://github.com/NonoHM/budgetpilot/issues/559)) ([82b6bdb](https://github.com/NonoHM/budgetpilot/commit/82b6bdb81d1c7f6f505a0d407fef2a3e1e91d8c7))

## [0.14.3](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.14.2...budgetpilot-v0.14.3) (2026-09-01)


### Bug Fixes

* **dashboard,reports:** the period control gains the calendar it never had ([#549](https://github.com/NonoHM/budgetpilot/issues/549)) ([b105388](https://github.com/NonoHM/budgetpilot/commit/b1053887dd27d227d689c947ae5eae389671b8ae))
* **deps:** bump the distroless runtime to 774b7d0, clearing CVE-2026-14456 ([b8b690e](https://github.com/NonoHM/budgetpilot/commit/b8b690e016c10d97e5342d750c27b94a780a862e))
* **deps:** force mariadb 3.5.3 so the image stops shipping CVE-2026-55215 ([c359955](https://github.com/NonoHM/budgetpilot/commit/c359955747ca231ee4bfef378715604434d284c6))
* **insights:** suppress model reasoning so a thinking model can answer at all ([#554](https://github.com/NonoHM/budgetpilot/issues/554)) ([7b99c79](https://github.com/NonoHM/budgetpilot/commit/7b99c79ecf240e361547baa15321a12c38d87767))


### Maintenance

* bump the npm-patch-minor group with 7 updates ([#540](https://github.com/NonoHM/budgetpilot/issues/540)) ([04b9800](https://github.com/NonoHM/budgetpilot/commit/04b98006374868535e79e700042764f05caae1cf))
* **deps:** bump the npm-lint-tooling group with 2 updates ([7923299](https://github.com/NonoHM/budgetpilot/commit/79232990d353629261c59f04e8ac0ddd34d82ee4))
* **scripts:** a one-command local stack so changes reach a browser before they ship ([#551](https://github.com/NonoHM/budgetpilot/issues/551)) ([5750858](https://github.com/NonoHM/budgetpilot/commit/5750858307c0f7e87539685d35003829adb23afe))

## [0.14.2](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.14.1...budgetpilot-v0.14.2) (2026-08-25)


### Bug Fixes

* **insights:** the local AI path says which of six things went wrong ([#528](https://github.com/NonoHM/budgetpilot/issues/528)) ([69f193f](https://github.com/NonoHM/budgetpilot/commit/69f193fcae3d31582c4c3f47b8ab17774421c232)), closes [#524](https://github.com/NonoHM/budgetpilot/issues/524)


### Documentation

* **audits:** the tracker sort, as it was run ([#522](https://github.com/NonoHM/budgetpilot/issues/522)) ([fd8685c](https://github.com/NonoHM/budgetpilot/commit/fd8685cd7c5f82659c70ee04fc0aef597e522a31))

## [0.14.1](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.14.0...budgetpilot-v0.14.1) (2026-08-25)


### Bug Fixes

* **categories:** the stored sentinel stops reaching three screens, and a sweep stops the fourth ([#494](https://github.com/NonoHM/budgetpilot/issues/494)) ([83ed6ec](https://github.com/NonoHM/budgetpilot/commit/83ed6ec602d690ad4d8490cca7ef957e90d9e3a6))
* **net-worth:** D4 moves to the column, so /settings cannot walk around it ([#508](https://github.com/NonoHM/budgetpilot/issues/508)) ([c6c59d5](https://github.com/NonoHM/budgetpilot/commit/c6c59d542734306ee4013cdc73f47f849a3bb7a0))
* **net-worth:** the Connecté badge stops outliving the connection that earned it ([#505](https://github.com/NonoHM/budgetpilot/issues/505)) ([1d28799](https://github.com/NonoHM/budgetpilot/commit/1d28799f54b355cddccefee1e1fad882ae8c4393))
* **reports,dashboard:** the period fields stop rendering in the browser's locale ([#495](https://github.com/NonoHM/budgetpilot/issues/495)) ([fab3633](https://github.com/NonoHM/budgetpilot/commit/fab3633b34bf7578449f3024563d78decc5a7144))


### Documentation

* **audits:** the architecture audit, as it was run ([#517](https://github.com/NonoHM/budgetpilot/issues/517)) ([e605773](https://github.com/NonoHM/budgetpilot/commit/e605773ba89c0e67f26945964b8c168a87ee078e))
* **bank-sync:** a nine-step setup path, and the overlay that makes step 6 possible ([#493](https://github.com/NonoHM/budgetpilot/issues/493)) ([9c2d32b](https://github.com/NonoHM/budgetpilot/commit/9c2d32b547b8193435e103bc58a2325318b0db9b))
* **bank-sync:** register a certificate over HTTPS, not a public key over HTTP ([#490](https://github.com/NonoHM/budgetpilot/issues/490)) ([3f0df8a](https://github.com/NonoHM/budgetpilot/commit/3f0df8a861d5d547a641bd4964405b854231a679))

## [0.14.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.13.1...budgetpilot-v0.14.0) (2026-08-24)


### Features

* **accounts:** the account a statement belongs to ([#480](https://github.com/NonoHM/budgetpilot/issues/480)) ([6cba949](https://github.com/NonoHM/budgetpilot/commit/6cba9494c28f82d001a37acaaeb2d66754781a15))
* **import:** version 3 of the deduplication key, and the recompute that makes it affordable ([#465](https://github.com/NonoHM/budgetpilot/issues/465)) ([30fdbe9](https://github.com/NonoHM/budgetpilot/commit/30fdbe9b402de82eb4b4e954aa1a5569bb99b2a4))
* **money:** a currency field and an exponent field, in the same change, on 64-bit columns ([#462](https://github.com/NonoHM/budgetpilot/issues/462)) ([8dbf68e](https://github.com/NonoHM/budgetpilot/commit/8dbf68e86538e4d1c6f48eb7d5177cc76ef6a4bf))


### Bug Fixes

* close the four gaps that compose into silent data loss on a major ([#450](https://github.com/NonoHM/budgetpilot/issues/450)) ([542ab87](https://github.com/NonoHM/budgetpilot/commit/542ab87108311163c0e1de3863011f6908b4ce2c))
* **import:** the account question is asked where the refusal is ([#487](https://github.com/NonoHM/budgetpilot/issues/487)) ([04115f3](https://github.com/NonoHM/budgetpilot/commit/04115f3a29aed7b8c7c1b75188df5d792571f49d))
* **net-worth:** as of today means now, not noon ([#443](https://github.com/NonoHM/budgetpilot/issues/443)) ([61c6b4a](https://github.com/NonoHM/budgetpilot/commit/61c6b4a961b49f1b5c53eda6279093bd9325ab48))
* the four 1.0 blockers from the pre-1.0 audit ([#439](https://github.com/NonoHM/budgetpilot/issues/439)) ([5edf309](https://github.com/NonoHM/budgetpilot/commit/5edf309c0874b1b42b7f12428d18e19fbc0b2609))
* the remaining pre-1.0 interface cleanups, and two corrections to the audit ([#456](https://github.com/NonoHM/budgetpilot/issues/456)) ([57c3a55](https://github.com/NonoHM/budgetpilot/commit/57c3a55ac3c83219225ba3d33de7ff9a756d9fb4))


### Behaviour and internals

* **money:** one module that knows an amount is scaled by a power of ten ([#461](https://github.com/NonoHM/budgetpilot/issues/461)) ([ec71b12](https://github.com/NonoHM/budgetpilot/commit/ec71b125f0eef015c0a18d65599566cf235d1b55))


### Documentation

* a truthful limitations list, a pin that resolves itself, and a version the app can name ([#440](https://github.com/NonoHM/budgetpilot/issues/440)) ([f77c049](https://github.com/NonoHM/budgetpilot/commit/f77c049aea87ca01c684b679f330d82f398db179))
* **agents:** how much rigour a change earns, in three tiers ([#489](https://github.com/NonoHM/budgetpilot/issues/489)) ([dea87c2](https://github.com/NonoHM/budgetpilot/commit/dea87c20c51e8419301ccd51fb2af4f9219ce80e))
* **agents:** narrow the em dash rule to prose, and gate the half that is a file ([#444](https://github.com/NonoHM/budgetpilot/issues/444)) ([58a5b7f](https://github.com/NonoHM/budgetpilot/commit/58a5b7ff906b1bb6ceb0205f0ca5d77ce6f865c4))
* **money:** the currency and exponent rule, and the design note for the two stored forms ([7a86fbc](https://github.com/NonoHM/budgetpilot/commit/7a86fbcf10d375669266d81f30f6b45c197b4089))
* **net-worth:** the sync comment loses its scenario and keeps its invariant ([#448](https://github.com/NonoHM/budgetpilot/issues/448)) ([50b284e](https://github.com/NonoHM/budgetpilot/commit/50b284ebf8479f98c6cedc66dcad6706698c47a5))
* the pre-1.0 interface audit, as it was run ([#455](https://github.com/NonoHM/budgetpilot/issues/455)) ([03e36fe](https://github.com/NonoHM/budgetpilot/commit/03e36feda46a0aa89c546e2f6d237a7ae1ba6da7))


### Maintenance

* bump eslint-plugin-svelte in the npm-lint-tooling group ([#445](https://github.com/NonoHM/budgetpilot/issues/445)) ([4943c1c](https://github.com/NonoHM/budgetpilot/commit/4943c1c9f1635c77bdac9dc76828356eb2d4ab60))
* bump the actions-patch-minor group across 1 directory with 2 updates ([#447](https://github.com/NonoHM/budgetpilot/issues/447)) ([189925f](https://github.com/NonoHM/budgetpilot/commit/189925ff6e656eb6ceab74247e0a29ff254377bc))
* bump the npm-patch-minor group with 5 updates ([#446](https://github.com/NonoHM/budgetpilot/issues/446)) ([664c069](https://github.com/NonoHM/budgetpilot/commit/664c0699fbaa0a59ed38805463aa4c04a7214a15))
* **claude:** path-scoped rules for skill auto-invocation, and two Skill denies ([#463](https://github.com/NonoHM/budgetpilot/issues/463)) ([b1778a6](https://github.com/NonoHM/budgetpilot/commit/b1778a66ed760a7a2e4f30639e95f89f87ab1252))

## [0.13.1](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.13.0...budgetpilot-v0.13.1) (2026-08-20)


### Bug Fixes

* five small defects and the half of [#372](https://github.com/NonoHM/budgetpilot/issues/372) that does not wait on an account model ([#412](https://github.com/NonoHM/budgetpilot/issues/412)) ([0e0cb56](https://github.com/NonoHM/budgetpilot/commit/0e0cb56ee826253056b6f9c9f790139970a9d180))
* **import,budget:** a two-date cell is refused, and budget spending agrees with every other money read ([#411](https://github.com/NonoHM/budgetpilot/issues/411)) ([296e204](https://github.com/NonoHM/budgetpilot/commit/296e204e3b9e3722df9b2bda807c3df73d567d5d))
* **tags:** removing a tag says so, instead of leaving « ajoutée » standing ([#421](https://github.com/NonoHM/budgetpilot/issues/421)) ([49b55ad](https://github.com/NonoHM/budgetpilot/commit/49b55ada36f6161424ac1999fef5072accb234b5))
* the six things a blind walk of 0.13.0 found, two of which change your numbers ([#409](https://github.com/NonoHM/budgetpilot/issues/409)) ([f4e7cfc](https://github.com/NonoHM/budgetpilot/commit/f4e7cfc1ddeb15abdd112075b12e8208e16e34e9))
* **transactions:** a refused save in the detail panel now says why ([#420](https://github.com/NonoHM/budgetpilot/issues/420)) ([bc9838e](https://github.com/NonoHM/budgetpilot/commit/bc9838e4696e405ca106ce4dc016e2ccce5a7797))


### Maintenance

* stop tracking Serena's project config, which rewrites itself ([#398](https://github.com/NonoHM/budgetpilot/issues/398)) ([1c68f50](https://github.com/NonoHM/budgetpilot/commit/1c68f50d6dcc0f82a81c3410fe36e73bcc79c7e3))

## [0.13.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.12.1...budgetpilot-v0.13.0) (2026-08-19)


### Features

* **boot:** validate the install once, and reach the operator before the CSRF wall ([#374](https://github.com/NonoHM/budgetpilot/issues/374)) ([af71ec8](https://github.com/NonoHM/budgetpilot/commit/af71ec88d9af44816bc6ef16d0b14e6f81933606))
* **import:** a corrected import replaces the batch it was launched from ([#384](https://github.com/NonoHM/budgetpilot/issues/384)) ([5b55efd](https://github.com/NonoHM/budgetpilot/commit/5b55efd984a597049c6a4d89b4188d1915b598fc))
* **import:** the import path's remaining visual debt, and the state the referential never wrote ([#393](https://github.com/NonoHM/budgetpilot/issues/393)) ([3e4c538](https://github.com/NonoHM/budgetpilot/commit/3e4c538df9ce34762f9e2a288d7cb5d200d90d07))


### Bug Fixes

* **dashboard:** key the empty state on the account, not on the period ([#376](https://github.com/NonoHM/budgetpilot/issues/376)) ([5caf53c](https://github.com/NonoHM/budgetpilot/commit/5caf53c2681fc5c1a0454f643336f3c047738e73))
* **import:** the summary counts refused rows and stops implying a sum ([#386](https://github.com/NonoHM/budgetpilot/issues/386)) ([41be7ab](https://github.com/NonoHM/budgetpilot/commit/41be7ab5047b0665ff968506b4c27f4722eb6731))


### Documentation

* **import:** correct what the import pages claim, and say what 0.12 added ([#370](https://github.com/NonoHM/budgetpilot/issues/370)) ([32cbb59](https://github.com/NonoHM/budgetpilot/commit/32cbb5942d06cd691beed3662c7cbc9426a9012b))
* **import:** the summary screenshot gets a capture step, and the referential stops disagreeing with itself ([#397](https://github.com/NonoHM/budgetpilot/issues/397)) ([8e596d4](https://github.com/NonoHM/budgetpilot/commit/8e596d40aac96529ba47486f9a2257b9da689611)), closes [#387](https://github.com/NonoHM/budgetpilot/issues/387)

## [0.12.1](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.12.0...budgetpilot-v0.12.1) (2026-08-16)

**One screen, finished.** 0.12.0 made a bank statement BudgetPilot does not recognise importable.
This release makes the screen that does it usable on a desktop.

### The column designation screen shows your file

At 1280 it was a narrow column of role pickers with two thirds of the window empty: you chose
which column held the date from three sample values, with no view of the statement itself. It now
draws the file beside the pickers — real consecutive rows, columns in the file's own order, the
role you assigned printed above each column's own header, and the columns you ignored dimmed
rather than hidden. A wide statement scrolls sideways and says how much of it you are seeing.

**The rows are your file's real rows.** The values in the pickers are chosen to be
*distinguishing* — a sparse column shows you its own three values rather than three blanks — which
means they do not line up into rows. Laid out as a grid they would have shown you a transaction
your statement does not contain, so the preview reads the file again instead.

### The screen has its navigation back

It was showing without the header or the main navigation, so the only way off it was its own
« Annuler » — while the same screen reached from `Imports → Voir les colonnes` had both. They
agree now.

On a phone the screen still takes the whole window, deliberately: the bottom tab bar used to be
painted over the import button.

### Upgrading

Nothing to do. No schema change, no configuration change.

### Bug Fixes

* **import:** the designation screen draws its file at 1280 and keeps the desktop chrome ([#367](https://github.com/NonoHM/budgetpilot/issues/367)) ([a3e289f](https://github.com/NonoHM/budgetpilot/commit/a3e289fa7bcda6e9c200279ad61c7be906ba6c3a)), closes [#350](https://github.com/NonoHM/budgetpilot/issues/350)


### Maintenance

* release as 0.12.1 rather than 0.13.0 ([#369](https://github.com/NonoHM/budgetpilot/issues/369)) ([112fcfb](https://github.com/NonoHM/budgetpilot/commit/112fcfbfbfd3b4db87cc2ca52948f0ba85e1e56a))

## [0.12.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.11.2...budgetpilot-v0.12.0) (2026-08-16)

**This release is about one thing: importing a bank statement BudgetPilot does not recognise.**
The list below is thirty-odd commits; four of them change what happens to your money, and those
four are worth reading before you upgrade.

### If you import statements, read this

**A statement re-imported through different columns used to double your figures silently. It now
warns.** Duplicate detection compares the columns you designated, so the same statement read a
second time under a different label column produced a second set of transactions, reported as an
ordinary success. If two of your imports already overlap, the app now names them instead of
adding to the pile. Check `/imports` for two runs of the same file if you imported anything twice
since 0.11.

**Remembered column choices can now be removed.** BudgetPilot remembers one answer per header
shape, and until now nothing deleted one — with a cap on how many you may hold, that meant a user
who reached it could never import a new bank again. `Paramètres` has the list, one row per
correspondance, with a `Oublier` action. Removing one leaves every transaction it ever produced
in place; it removes the answer, not the history.

**A statement with no header row no longer loses its first transaction.** If your export starts
straight into data, tick « la première ligne contient des données » on the designation screen.
Before this release that answer never reached the parser, so the first row was read as a title and
silently dropped, on every import of that file.

**Dates written `01.06.2026` now import.** Day first, as the German, Swiss and Austrian convention
writes them. And when a date still cannot be read, the refusal says what it read and what it
wanted — « date non reconnue : « 01/06/26 » (attendu : JJ/MM/AAAA ou AAAA-MM-JJ) » — on all four
profiles rather than three.

### Also worth knowing

- **`Libellé` resolves.** The alias table folds accents, so the commonest French label header is
  no longer refused.
- **A file that refuses every row now offers the designation screen**, not just a file whose
  headers were unrecognised. Those two look identical from the outside and only one used to come
  with a way forward.
- **A page of identical refusals is one line and a count**, with the lines behind a reveal. The
  offer to fix your columns is no longer pushed below twenty-five copies of one sentence.
- **Revolut reads its English export**, and a statement declaring a non-euro currency is refused
  rather than relabelled.

### Known, and not fixed here

A date cell carrying two dates — `01/01/2026-01/01/2025`, as a « période » column might — imports
as the first of them without complaint (#366). Every impossible date is still refused; it is only
a cell holding more than one date that slips through. Filed with its measurement rather than
patched at the last moment, because the narrow fix risks the timestamp suffix that Revolut and
others legitimately write.

### Upgrading

No migration decision to make and no configuration change. The schema gains the column-mapping
table's link, applied by `prisma migrate deploy` as usual, and verified on SQLite, PostgreSQL 17
and MariaDB 11.



### Features

* **import:** 1280, as one control surface wearing a second chrome ([#333](https://github.com/NonoHM/budgetpilot/issues/333)) ([9ab1fce](https://github.com/NonoHM/budgetpilot/commit/9ab1fceb9e4b745f35a3a4967c725ef8a4d7bf8a))
* **import:** a file may declare at most 512 columns, for the screen rather than the parser ([#325](https://github.com/NonoHM/budgetpilot/issues/325)) ([1bda99c](https://github.com/NonoHM/budgetpilot/commit/1bda99cc017098d60ff320905be789e107d68f50))
* **import:** a file nothing recognises imports through the columns the user designated ([#328](https://github.com/NonoHM/budgetpilot/issues/328)) ([70de4cb](https://github.com/NonoHM/budgetpilot/commit/70de4cba10c9f92f9e9a426b8a9314fdb41a7b70))
* **import:** generic resolves its columns by alias, so real bank statements import ([#309](https://github.com/NonoHM/budgetpilot/issues/309)) ([9cb1daf](https://github.com/NonoHM/budgetpilot/commit/9cb1dafc56b4eaf4f553c0fd755fafebaab25cd0))
* **import:** the 390 designation screen, its picker, and the action that re-derives its own header list ([#330](https://github.com/NonoHM/budgetpilot/issues/330)) ([09e2368](https://github.com/NonoHM/budgetpilot/commit/09e2368b5d3149179c8bf87b705370cb1527da68))
* **import:** the column mapping model, on three migration histories, with both write paths guarded ([#327](https://github.com/NonoHM/budgetpilot/issues/327)) ([b366370](https://github.com/NonoHM/budgetpilot/commit/b3663702c018420133e2e61fc22ee56757cb8829))
* **import:** the duplicate-detection key stops depending on columns a file may not carry ([#323](https://github.com/NonoHM/budgetpilot/issues/323)) ([e528df2](https://github.com/NonoHM/budgetpilot/commit/e528df2fc0c184bec1b60defd3c359682d529499))
* **import:** the invalid-rows summary offers the way back to the columns ([#345](https://github.com/NonoHM/budgetpilot/issues/345)) ([3ac286e](https://github.com/NonoHM/budgetpilot/commit/3ac286efc2db2db289ea0f926f8b9406ec10cc7a)), closes [#342](https://github.com/NonoHM/budgetpilot/issues/342)
* **import:** the memorised columns are reachable and correctable from /imports ([#347](https://github.com/NonoHM/budgetpilot/issues/347)) ([8e45277](https://github.com/NonoHM/budgetpilot/commit/8e45277b6f1a11fd479c9eaabbd440cf5aa069da))
* **import:** the three components the column-designation screen needs, registered before anything consumes them ([#329](https://github.com/NonoHM/budgetpilot/issues/329)) ([eb1aa79](https://github.com/NonoHM/budgetpilot/commit/eb1aa79317f467b66d4f22ee5da2fb6e0a4b586a))


### Bug Fixes

* **import:** a debit/credit indicator column no longer makes every row income ([#321](https://github.com/NonoHM/budgetpilot/issues/321)) ([ddaf9f0](https://github.com/NonoHM/budgetpilot/commit/ddaf9f0cf4dfd1e259b50a90f88c6bf1e0d53771))
* **import:** a designated import reports its summary, on the run that designated it ([#341](https://github.com/NonoHM/budgetpilot/issues/341)) ([4bd10ec](https://github.com/NonoHM/budgetpilot/commit/4bd10ec17efe83105768b83b9de59791dc82b333)), closes [#338](https://github.com/NonoHM/budgetpilot/issues/338)
* **import:** a file that declares a non euro currency is refused, not relabelled ([#314](https://github.com/NonoHM/budgetpilot/issues/314)) ([d0ec79a](https://github.com/NonoHM/budgetpilot/commit/d0ec79aabfcca08e7a2769262015594c0f216232))
* **import:** a headerless file keeps its first transaction, and the fixture generator becomes tracked ([#365](https://github.com/NonoHM/budgetpilot/issues/365)) ([e53bd1c](https://github.com/NonoHM/budgetpilot/commit/e53bd1cf028e46e7572520f813b6f1f6bc6abf0f))
* **import:** a refusal is a structured fact, and header complaints lose their invented line numbers ([#305](https://github.com/NonoHM/budgetpilot/issues/305)) ([31697a5](https://github.com/NonoHM/budgetpilot/commit/31697a5c0e2aeffe86578472f528fbdb2303731d))
* **import:** refuse a split debit/credit statement at upload, before the screen opens ([#346](https://github.com/NonoHM/budgetpilot/issues/346)) ([ff1613f](https://github.com/NonoHM/budgetpilot/commit/ff1613f471e6627e82106678fe3f2b685e874150)), closes [#343](https://github.com/NonoHM/budgetpilot/issues/343)
* **import:** Revolut reads its English export, and its column order stops mattering ([#310](https://github.com/NonoHM/budgetpilot/issues/310)) ([14f055a](https://github.com/NonoHM/budgetpilot/commit/14f055ac9cf0c018366c7597f5fb523e64f6717b))
* **import:** the column picker's samples are chosen to discriminate, not taken from the top ([#344](https://github.com/NonoHM/budgetpilot/issues/344)) ([d57801d](https://github.com/NonoHM/budgetpilot/commit/d57801d04168f50de52115ea2322c550ce516e20))
* **import:** the date wall on the fourth profile, the columns you can forget, and the row that was being eaten ([#364](https://github.com/NonoHM/budgetpilot/issues/364)) ([062fde3](https://github.com/NonoHM/budgetpilot/commit/062fde3cbcc2861e37b93c0175d72bf88cfbc15b))
* **import:** the designation picker opens at 1280, anchored under the row that opened it ([#336](https://github.com/NonoHM/budgetpilot/issues/336)) ([f48990d](https://github.com/NonoHM/budgetpilot/commit/f48990d6823900a9b8b237a8ec440520ba834099))
* **import:** the duplicate-detection key stops depending on the file's name ([#317](https://github.com/NonoHM/budgetpilot/issues/317)) ([2dc895a](https://github.com/NonoHM/budgetpilot/commit/2dc895a19c5db916d7972fe04f4aa872b930b52d))
* **import:** the four blocking defects on the import path, and the copy that repeated itself ([#355](https://github.com/NonoHM/budgetpilot/issues/355)) ([6592256](https://github.com/NonoHM/budgetpilot/commit/659225652e447eb991de3b4cd923661d8c7a64f5))
* **import:** the page stops claiming five profiles are offered, because none is ([#311](https://github.com/NonoHM/budgetpilot/issues/311)) ([21a85bc](https://github.com/NonoHM/budgetpilot/commit/21a85bc86474419593eb20eb65211734049f0fd6))
* **import:** the rescue reaches the file whose values failed, and the date says what it wants ([#362](https://github.com/NonoHM/budgetpilot/issues/362)) ([d5fe138](https://github.com/NonoHM/budgetpilot/commit/d5fe13868980f18e1494e0af04e70a6ea395bf44))
* **import:** the silent double import, and the two it already made ([#359](https://github.com/NonoHM/budgetpilot/issues/359)) ([88262b5](https://github.com/NonoHM/budgetpilot/commit/88262b59aaad94eca78466e1c071c5a424277153))


### Documentation

* **contributing:** a break patch is undone in a finally, not on the next line ([#361](https://github.com/NonoHM/budgetpilot/issues/361)) ([f47cc30](https://github.com/NonoHM/budgetpilot/commit/f47cc30088cdde62eee5579cc6d283289cd36245))
* **import:** the manual describes designation, and stops promising it in the future tense ([#337](https://github.com/NonoHM/budgetpilot/issues/337)) ([43514f3](https://github.com/NonoHM/budgetpilot/commit/43514f3ef96b780d7b18de3bda9aecfd98fbaa9b))


### Maintenance

* bump distroless/nodejs24-debian13 from `af85d11` to `fbbdda8` ([#295](https://github.com/NonoHM/budgetpilot/issues/295)) ([2ff18f9](https://github.com/NonoHM/budgetpilot/commit/2ff18f96c785ace30930046a34bc101de6cacf84))
* bump the actions-patch-minor group with 2 updates ([#297](https://github.com/NonoHM/budgetpilot/issues/297)) ([e9bf2ef](https://github.com/NonoHM/budgetpilot/commit/e9bf2ef6dcb21aa53ba45ace565757f693ae2b8c))
* bump the npm-lint-tooling group across 1 directory with 2 updates ([#293](https://github.com/NonoHM/budgetpilot/issues/293)) ([c3e7093](https://github.com/NonoHM/budgetpilot/commit/c3e7093cf2c1c079bb0e026b56ddf136b2090ceb))
* bump the npm-patch-minor group with 8 updates ([#296](https://github.com/NonoHM/budgetpilot/issues/296)) ([226d8ff](https://github.com/NonoHM/budgetpilot/commit/226d8ff3da8a4f867a10763de01032aceb54c392))

## [0.11.2](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.11.1...budgetpilot-v0.11.2) (2026-08-13)


### Bug Fixes

* **backup:** bound a restore by its structure, before the parse that costs ([#286](https://github.com/NonoHM/budgetpilot/issues/286)) ([f85b37f](https://github.com/NonoHM/budgetpilot/commit/f85b37f199fc21cef14e86cc5edac55700c8fdad)), closes [#276](https://github.com/NonoHM/budgetpilot/issues/276)
* **import:** bound what an xlsx expands to, not just what it weighs ([#282](https://github.com/NonoHM/budgetpilot/issues/282)) ([bc59cc8](https://github.com/NonoHM/budgetpilot/commit/bc59cc8625f8644c4674324883aea63b94acb9e7))
* **import:** make isValidIsoDate a predicate, and delete the workaround it forced ([#278](https://github.com/NonoHM/budgetpilot/issues/278)) ([c539dae](https://github.com/NonoHM/budgetpilot/commit/c539dae45a000a18fe6df27d6a7d3089cb0c4ccc)), closes [#275](https://github.com/NonoHM/budgetpilot/issues/275)


### Documentation

* **agents:** state what a test has to do, and what a green one does not say ([#279](https://github.com/NonoHM/budgetpilot/issues/279)) ([9a13089](https://github.com/NonoHM/budgetpilot/commit/9a130890ba0bb06dcff3a056ba589316f8ca8c85))
* **configuration:** BODY_SIZE_LIMIT named the wrong limit ([#285](https://github.com/NonoHM/budgetpilot/issues/285)) ([d2ba73d](https://github.com/NonoHM/budgetpilot/commit/d2ba73d008be98734c274b7b9c4c1f9b9a7e4ce6))
* **database:** require TLS on a remote database, and say which parameter ([#256](https://github.com/NonoHM/budgetpilot/issues/256)) ([7689347](https://github.com/NonoHM/budgetpilot/commit/7689347bf3833aac0c47345b3a59dc18b03f5759))
* **operations:** document how to roll back a release, and serialise publishes ([#239](https://github.com/NonoHM/budgetpilot/issues/239)) ([54d9032](https://github.com/NonoHM/budgetpilot/commit/54d9032db81890a84da444d165f82ff2d6e98843))
* **security:** add the Best Practices badge, and say what both badges do not mean ([#243](https://github.com/NonoHM/budgetpilot/issues/243)) ([85d4b6b](https://github.com/NonoHM/budgetpilot/commit/85d4b6bdf39e55d393f7769591ac7b3487f62dc7))
* **security:** publish what was verified, by whom, and what is not covered ([#287](https://github.com/NonoHM/budgetpilot/issues/287)) ([bad452f](https://github.com/NonoHM/budgetpilot/commit/bad452f7bd3be742f0ef8cef62365074f37b0666))
* **security:** state the ASVS 5.0 Level 2 self-assessment, retire the 4.0.3 citations ([#257](https://github.com/NonoHM/budgetpilot/issues/257)) ([4a5d945](https://github.com/NonoHM/budgetpilot/commit/4a5d945b7ce1c5ecb3cbdfff821333105d9b8b56))


### Maintenance

* ignore the security programme's working directory ([#268](https://github.com/NonoHM/budgetpilot/issues/268)) ([20d38d1](https://github.com/NonoHM/budgetpilot/commit/20d38d11b2299691da8acace8d3454fa2031f1ba))

## [0.11.1](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.11.0...budgetpilot-v0.11.1) (2026-08-13)


### Bug Fixes

* **security:** sign 0.11.0's successor, and stop a signing failure losing the SBOM ([#237](https://github.com/NonoHM/budgetpilot/issues/237)) ([ec120f7](https://github.com/NonoHM/budgetpilot/commit/ec120f7da8ecfc3dbfc1c0ec347cd1fd0353560e))

## [0.11.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.10.0...budgetpilot-v0.11.0) (2026-08-13)


### Features

* **security:** sign the published image and the release SBOM ([#218](https://github.com/NonoHM/budgetpilot/issues/218)) ([#235](https://github.com/NonoHM/budgetpilot/issues/235)) ([172f88d](https://github.com/NonoHM/budgetpilot/commit/172f88d9c3bac3000ba04ad961617414db34bc5b))


### Documentation

* **security:** state when a change needs a new penetration-testing pass ([#234](https://github.com/NonoHM/budgetpilot/issues/234)) ([381415f](https://github.com/NonoHM/budgetpilot/commit/381415fbf6f4807924419cd9cfd9e265bc20cf69))

## [0.10.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.9.1...budgetpilot-v0.10.0) (2026-08-12)


### ⚠ BREAKING CHANGES

* reverse-proxy deployments must remove ADDRESS_HEADER and XFF_DEPTH and set TRUSTED_PROXIES to the proxy's IP or CIDR, or the app refuses to start. The bundled Caddy overlay (docker-compose.proxy.yml) is already migrated. See docs/operations.md "Before you upgrade past 0.9.1".

### Bug Fixes

* **insights:** the AI prompt now admits when it shares transaction labels ([#216](https://github.com/NonoHM/budgetpilot/issues/216)) ([#232](https://github.com/NonoHM/budgetpilot/issues/232)) ([d48fd91](https://github.com/NonoHM/budgetpilot/commit/d48fd91d442ce00801cff21ab93b9946e6b04652))
* **security:** re-validate redirect targets against the host allowlist on provider fetches ([#215](https://github.com/NonoHM/budgetpilot/issues/215)) ([#231](https://github.com/NonoHM/budgetpilot/issues/231)) ([6480db8](https://github.com/NonoHM/budgetpilot/commit/6480db8e69aa68af6f75a97694e089efdfdcaba6))
* **settings:** re-authenticate before deleting an account, and localise the phrase ([#220](https://github.com/NonoHM/budgetpilot/issues/220), [#203](https://github.com/NonoHM/budgetpilot/issues/203)) ([#230](https://github.com/NonoHM/budgetpilot/issues/230)) ([aba0bee](https://github.com/NonoHM/budgetpilot/commit/aba0bee9eada86fdcec5f0ebbbe98626c5bf3141))
* validate X-Forwarded-For against a TRUSTED_PROXIES allowlist ([#219](https://github.com/NonoHM/budgetpilot/issues/219)) ([#226](https://github.com/NonoHM/budgetpilot/issues/226)) ([4b6ca13](https://github.com/NonoHM/budgetpilot/commit/4b6ca132ba56b46043a3b8a40eb4c116c3003c75))


### Documentation

* add the OpenSSF Scorecard badge, with what it does and does not measure ([#233](https://github.com/NonoHM/budgetpilot/issues/233)) ([220f65f](https://github.com/NonoHM/budgetpilot/commit/220f65ffe39675c3f4087d576ec46d77e2416b92))

## [0.9.1](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.9.0...budgetpilot-v0.9.1) (2026-08-12)


### Documentation

* record where this project differs, and what it will not do ([#183](https://github.com/NonoHM/budgetpilot/issues/183)) ([9309908](https://github.com/NonoHM/budgetpilot/commit/930990863cd8de437807768ce365c43662572d03))

## [0.9.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.8.1...budgetpilot-v0.9.0) (2026-08-12)


### Features

* **categories:** offer to rename the seeded categories into your own language ([#181](https://github.com/NonoHM/budgetpilot/issues/181)) ([cd15816](https://github.com/NonoHM/budgetpilot/commit/cd158166fb38c39276398b47386d6f7a1a43ff35))
* **db:** clear Category.defaultKey on every install ([#162](https://github.com/NonoHM/budgetpilot/issues/162)) ([#177](https://github.com/NonoHM/budgetpilot/issues/177)) ([b56b095](https://github.com/NonoHM/budgetpilot/commit/b56b095bb69c5d94a515ce4b54fbc805094a7190))


### Documentation

* **categories:** a category has one name, and say so everywhere ([#162](https://github.com/NonoHM/budgetpilot/issues/162)) ([#182](https://github.com/NonoHM/budgetpilot/issues/182)) ([10a0da1](https://github.com/NonoHM/budgetpilot/commit/10a0da1afdace190cb997e8ab2d719df88429d14))

## [0.8.1](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.8.0...budgetpilot-v0.8.1) (2026-08-12)


### Bug Fixes

* **build:** stop hiding operator-facing changes from the changelog ([#178](https://github.com/NonoHM/budgetpilot/issues/178)) ([37c55f6](https://github.com/NonoHM/budgetpilot/commit/37c55f615476ba195ad6ead70aa27bb5b1e46336))
* **categories:** pause rules whose target category was deleted ([#161](https://github.com/NonoHM/budgetpilot/issues/161)) ([#173](https://github.com/NonoHM/budgetpilot/issues/173)) ([ee337e1](https://github.com/NonoHM/budgetpilot/commit/ee337e192aee4c070b3bf06d63f2abee990e3666))
* **i18n:** remove em dashes from the strings users actually read ([#170](https://github.com/NonoHM/budgetpilot/issues/170)) ([546a4ea](https://github.com/NonoHM/budgetpilot/commit/546a4ea572e94e0a26d692f6b92c314f6ac64fa4))


### Behaviour and internals

* **categories:** seeded categories now show their stored French name until you rename them. An English instance that displayed "Groceries" for the category stored as "Alimentation" now displays "Alimentation", because a category's stored name has become its only name and there is no translation layer left. Nothing is renamed, no data moves, and every budget, rule and report keeps pointing where it did. A later release adds a one-click prompt on /categories that renames the seeded categories into the language you read. ([#162](https://github.com/NonoHM/budgetpilot/issues/162)) ([#176](https://github.com/NonoHM/budgetpilot/issues/176)) ([98c281c](https://github.com/NonoHM/budgetpilot/commit/98c281cf0bf9721c1037af1e7a5a50951b5642a7))


### Documentation

* replace em dashes with the punctuation each sentence wants ([#169](https://github.com/NonoHM/budgetpilot/issues/169)) ([4844684](https://github.com/NonoHM/budgetpilot/commit/48446845c01c9ba29057ec4730d885cf098807cc))

## [0.8.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.7.0...budgetpilot-v0.8.0) (2026-08-10)


### Features

* **a11y:** a polite announcer that survives a value changing on every keystroke ([53cb500](https://github.com/NonoHM/budgetpilot/commit/53cb5008a94f36a3da0c7afef674c98f44735d69))
* **budget:** the dashboard boundary emits allocations alongside transactions ([17ab5dc](https://github.com/NonoHM/budgetpilot/commit/17ab5dc8b3238c76927c1798d6d90bcd135ee4de))
* **db:** add TransactionSplit, with backup export and restore ([3f882d1](https://github.com/NonoHM/budgetpilot/commit/3f882d1f24e93a54a3fe74795f9af5d39321e5c9))
* **domain:** add CategoryAllocation and the total allocation read ([c2962c9](https://github.com/NonoHM/budgetpilot/commit/c2962c9e5b2796bf640d5a2207394fa858438139))
* **domain:** add distributeEvenly for the even-split helper ([b89da59](https://github.com/NonoHM/budgetpilot/commit/b89da597e1e21f58d28a836d66e1164ee36770bc))
* **export:** one line per allocation, and the three columns that pay for it ([c7c7b92](https://github.com/NonoHM/budgetpilot/commit/c7c7b921c551c0b58e18775ec2064c3eab06b0c7))
* **import:** a SECOND maison profile, never an edit to the first ([e168c3f](https://github.com/NonoHM/budgetpilot/commit/e168c3f0b92346094f059004a57fb94feaa98de6))
* **import:** imported parts go through replaceSplits, never at the table ([1bfda30](https://github.com/NonoHM/budgetpilot/commit/1bfda30a9c4798e6eead64b2ed4416e47773bc6b))
* **money:** every per-category read goes through allocations, guarded per engine ([a70d7d1](https://github.com/NonoHM/budgetpilot/commit/a70d7d1baf81d5b10de2f447e97892ed4607b62e))
* **sheet:** the way back never scrolls either, in every sheet ([52055f6](https://github.com/NonoHM/budgetpilot/commit/52055f65d6dd4b3fa4e20083c02dd979d634ee68))
* **splits:** a category deleted in another window, at both moments 1r names ([8a081ae](https://github.com/NonoHM/budgetpilot/commit/8a081ae258ae5d9350b505fb7866002cc2db0811))
* **splits:** a répartie transaction leaves every identity-side pile and write ([ab0a3e7](https://github.com/NonoHM/budgetpilot/commit/ab0a3e713b55a163f6b4fdd36ab0c038df9c5155))
* **splits:** a répartition indicator on three parent-shaped surfaces ([323c556](https://github.com/NonoHM/budgetpilot/commit/323c556f319003be39feffe9fe27f9d02be07cff))
* **splits:** filtered totals sum the matching parts, and ?category= reaches them ([8265dd8](https://github.com/NonoHM/budgetpilot/commit/8265dd8bddf23b19f088dfcd75e849fd084a90d6))
* **splits:** focus after add and remove, made a decision rather than a coincidence ([dcabdb7](https://github.com/NonoHM/budgetpilot/commit/dcabdb709215609bad30adbab91ca53c7e2b998b))
* **splits:** the Catégorie column stops describing the parent ([399eb6a](https://github.com/NonoHM/budgetpilot/commit/399eb6a73aa46e334571ae553304451ae1d139cf))
* **splits:** the editor and its write path — one panel, three entrances ([1879f8e](https://github.com/NonoHM/budgetpilot/commit/1879f8e429ff6b2f402c3a3ec4619c34f3fc64fb))
* **splits:** the editor becomes reachable — one door, two mounts, one lock ([d20ee39](https://github.com/NonoHM/budgetpilot/commit/d20ee391583e527bbda135f621a1300e715f4a2f))
* **splits:** the load hands each row its indicator, through the canonical read ([cde97aa](https://github.com/NonoHM/budgetpilot/commit/cde97aa7177e63030790ffb2bfb5d54cda945af2))
* **splits:** the remainder band and its announcement, as one component ([f648109](https://github.com/NonoHM/budgetpilot/commit/f648109b331ad3c3327dbacce578cae5d6b264b0))
* **splits:** the remainder's arithmetic, in the parent's sign rather than the raw one ([5516a03](https://github.com/NonoHM/budgetpilot/commit/5516a0375597abb758c8a9b48fcd0ea1f0f266f5))
* **splits:** the Répartition filter, conditional and counted, on all four surfaces ([62d4151](https://github.com/NonoHM/budgetpilot/commit/62d4151001382a62801a0816642b327a749a44b7))
* **splits:** the repeatable part, two lines and three note states ([e260167](https://github.com/NonoHM/budgetpilot/commit/e260167950f61d3189232d9e442934601493ba05))
* **splits:** the row indicator's rule, and the badge that renders it ([aedfa7f](https://github.com/NonoHM/budgetpilot/commit/aedfa7fa8d6610ce217ed6dd7add6f7280022560))
* **splits:** the saving state, and the remount that has to come with it ([74459c1](https://github.com/NonoHM/budgetpilot/commit/74459c1ce897c15c81e9892fa23bf59d1a02c584))
* **splits:** what the load hands the editor — ids, ordered parts, and a door ([7904d6e](https://github.com/NonoHM/budgetpilot/commit/7904d6e70cf43b6551dd203c52e8bbc1cef8e9d3))
* **transactions:** replaceSplits, the single write path for a repartition ([06e8c57](https://github.com/NonoHM/budgetpilot/commit/06e8c573f6d737149a2febd3de7641cd011f9527))
* **transactions:** split transactions — category allocation, filtered rows, UI conformance ([ce9afb6](https://github.com/NonoHM/budgetpilot/commit/ce9afb653b3c53199470a30e04c662488055d488))
* **ui:** Combobox neutralises without going mute ([3ba3d44](https://github.com/NonoHM/budgetpilot/commit/3ba3d447cc52c9a60358c72ad5c1d18bb09aae2b))
* **ui:** the three shared controls the split editor needs, each as a real prop ([390a30f](https://github.com/NonoHM/budgetpilot/commit/390a30f49ba016a07264a003cc512e9a928e2a86))


### Bug Fixes

* **backup:** a part must carry its parent's sign, on every write path ([9a3abf7](https://github.com/NonoHM/budgetpilot/commit/9a3abf70929e51cead5bd80847785c204d93edc8))
* **backup:** enforce the per-transaction tag cap on restore ([#160](https://github.com/NonoHM/budgetpilot/issues/160)) ([0f27ea2](https://github.com/NonoHM/budgetpilot/commit/0f27ea2448dd46411132f3a99ffcf518c088e2ed))
* **budgets:** fold the category name, and name the month in UTC ([3d8c947](https://github.com/NonoHM/budgetpilot/commit/3d8c9477f074e53d56a5d84608259208b49fca22))
* **budgets:** the folded key is a constraint now, not a docstring ([7486689](https://github.com/NonoHM/budgetpilot/commit/7486689023d4615bb90e694801f16bce65e416fa))
* **categories:** move every stored reference when a category is renamed ([#157](https://github.com/NonoHM/budgetpilot/issues/157)) ([ad320cd](https://github.com/NonoHM/budgetpilot/commit/ad320cd27194f3a4843bcd5f1ff533cbad0753ad))
* **deps:** take nanoid 3.3.18 and SvelteKit 2.70.2, and unblock the release gate ([#163](https://github.com/NonoHM/budgetpilot/issues/163)) ([c3363d3](https://github.com/NonoHM/budgetpilot/commit/c3363d34465a74d0212a15b7569c62cf7bf61638))
* **i18n:** punctuation that differs by locale belongs behind a function ([902a7f7](https://github.com/NonoHM/budgetpilot/commit/902a7f76d42a26d2b8a403e446f76b3f8799ad11))
* **i18n:** punctuation that differs by locale belongs behind a function ([2d5f562](https://github.com/NonoHM/budgetpilot/commit/2d5f562ad910843271722e6c0f46248b85be015a))
* **i18n:** type the locale parameter as string, not the two-locale union ([2d1fc69](https://github.com/NonoHM/budgetpilot/commit/2d1fc69cd08ca12790c42cc5df4dd9aece47cb43))
* **import:** the export's own sentinel, refused by the importer that reads it ([00a3a4f](https://github.com/NonoHM/budgetpilot/commit/00a3a4fe2a40545e385b99b4a5322cf3ea2f7603))
* **reports:** the donut centre through formatCents, like every other figure ([4a937ae](https://github.com/NonoHM/budgetpilot/commit/4a937ae7e2e1d84bb7e083371ade709568fea7ba))
* **rules:** the Category and Nature columns are columns, not transitions ([aed2025](https://github.com/NonoHM/budgetpilot/commit/aed202585d0003c987a6d5d5bbb03559fa65ff63))
* **rules:** the Category and Nature columns are columns, not transitions ([dec503d](https://github.com/NonoHM/budgetpilot/commit/dec503d6144ef864885bd3a534cd6e6dfd524a2f))
* **sheet:** opening a transaction no longer lands on Supprimer ([28e9ae1](https://github.com/NonoHM/budgetpilot/commit/28e9ae1900ab161aa13ca2375109d8a291445241))
* **splits:** a save that fails says so, instead of looking like one that worked ([3d72695](https://github.com/NonoHM/budgetpilot/commit/3d726950d8b8939dae9f5cd11f38abc3d2e8d433))
* **splits:** a SQLite host-parameter cap, and the batching it needed everywhere ([0c97b2b](https://github.com/NonoHM/budgetpilot/commit/0c97b2bb694e7313974622f0b8e25bdc2b95543d))
* **splits:** an unsplit settled occurrence borrows nothing from a later split one ([aa5dd32](https://github.com/NonoHM/budgetpilot/commit/aa5dd32ff0eccae365d1cd55b5f847263e9240b0))
* **splits:** reserve the badge's height on the desktop line, and keep the guard able to see it ([8b3fc2c](https://github.com/NonoHM/budgetpilot/commit/8b3fc2c28f5e731e699380ee935effed7ce8878a))
* **splits:** the dashboard reservation was two pixels short of its own badge ([91ccc56](https://github.com/NonoHM/budgetpilot/commit/91ccc565eb5f021f43dc6faf5e590d011ab2b46c))
* **splits:** the failure sentence belongs to the attempt, and to the row ([8220009](https://github.com/NonoHM/budgetpilot/commit/822000982b0fe14b1d7ea763951795231a4d210e))
* **splits:** the plate measured the column where it meant the content ([ec6b78b](https://github.com/NonoHM/budgetpilot/commit/ec6b78b00f80dca89bb2b736d19403a4c606e79f))
* **splits:** the plate measured the column where it meant the content ([3fafeff](https://github.com/NonoHM/budgetpilot/commit/3fafeff0b6d05d056d2d430899b193faf7c8b084))
* **tests:** a font-dependent pixel figure, and the second failure it manufactured ([243c8c4](https://github.com/NonoHM/budgetpilot/commit/243c8c4e3d9d057b8937f32942533fc6859dae37))
* **tests:** the reconciliation the brand made visible ([d56ca70](https://github.com/NonoHM/budgetpilot/commit/d56ca70b81f33baa736eec1bb1da583518c63e36))
* **transactions:** "is this a fragment" compares magnitudes, not signs it does not own ([c5869be](https://github.com/NonoHM/budgetpilot/commit/c5869be7c066314abf0c4912cb5aa23d67c7edd8))
* **transactions:** a category filter shows the matched part, not the dominant one ([ce1f8c2](https://github.com/NonoHM/budgetpilot/commit/ce1f8c2737891e9df2f9a079715043eb80a8475e))
* **transactions:** a row matched by identity alone shows zero, not the dominant part ([6f9a165](https://github.com/NonoHM/budgetpilot/commit/6f9a16506f62cf7bd0ce30787789d9f330902b8c))
* **transactions:** sign an imported expense by its direction, not by its column ([7e1b135](https://github.com/NonoHM/budgetpilot/commit/7e1b135ba8aeb51bbe1307c379c02f2d68c4225b))


### Performance Improvements

* **transactions:** the category filter's part branch gets a covering index ([26852b0](https://github.com/NonoHM/budgetpilot/commit/26852b0d4287299d341b72312ea278fe8b48a7e1))

## [0.7.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.6.0...budgetpilot-v0.7.0) (2026-08-04)


### Features

* **transactions:** a range calendar for Période, and the 390 conformance pass ([#117](https://github.com/NonoHM/budgetpilot/issues/117)) ([373dd99](https://github.com/NonoHM/budgetpilot/commit/373dd99dfb2b9d35d62b40709445a40d88904cf6))

## [0.6.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.5.0...budgetpilot-v0.6.0) (2026-08-03)


### Features

* **i18n:** fall back to English instead of French ([#107](https://github.com/NonoHM/budgetpilot/issues/107)) ([8af0c95](https://github.com/NonoHM/budgetpilot/commit/8af0c95d66d88e1a4a69199a089e82b1d9a57afb))
* **tags:** transverse tags on transactions ([#103](https://github.com/NonoHM/budgetpilot/issues/103)) ([eba7e77](https://github.com/NonoHM/budgetpilot/commit/eba7e7769bcf919cfd5d17c900c88af292cb5f75))
* **transactions:** Période, a filter dimension for a composite value ([#112](https://github.com/NonoHM/budgetpilot/issues/112)) ([0e724e9](https://github.com/NonoHM/budgetpilot/commit/0e724e9431bf561bf83284ec2c992d0b69040ed8))
* **transactions:** tags discoverability and the filter bar ([#108](https://github.com/NonoHM/budgetpilot/issues/108)) ([f90943c](https://github.com/NonoHM/budgetpilot/commit/f90943cad21c26b2e023ca7b2d0adf3df0848e34))


### Bug Fixes

* **register:** say the token is wrong instead of claiming registration is closed ([#105](https://github.com/NonoHM/budgetpilot/issues/105)) ([bf2db59](https://github.com/NonoHM/budgetpilot/commit/bf2db5937561cb51d5162de49c9dd712e92383ce))
* **register:** throttle BOOTSTRAP_TOKEN guessing ([#106](https://github.com/NonoHM/budgetpilot/issues/106)) ([49dffd8](https://github.com/NonoHM/budgetpilot/commit/49dffd82bb36ba3e9d9041106a1a171d20b64997))
* **transactions:** column pinning, search field placement, and the summary band ([#109](https://github.com/NonoHM/budgetpilot/issues/109)) ([dafe765](https://github.com/NonoHM/budgetpilot/commit/dafe76571a3663295648014b7f80ed052f2cb6b3))
* **transactions:** filter triggers at the referential 34px desktop height ([#111](https://github.com/NonoHM/budgetpilot/issues/111)) ([f04734a](https://github.com/NonoHM/budgetpilot/commit/f04734ac766f21f28208889edd8ed3594cf4c9aa))
* **transactions:** one height for the filter bar, and a panel that stays in its box ([#114](https://github.com/NonoHM/budgetpilot/issues/114)) ([627eb8b](https://github.com/NonoHM/budgetpilot/commit/627eb8b15f29594b06d624d2739030faa5904ceb))

## [0.5.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.4.0...budgetpilot-v0.5.0) (2026-08-01)


### Features

* **upcoming-bills:** badge transfer/investment streams instead of hiding them ([#100](https://github.com/NonoHM/budgetpilot/issues/100)) ([0978e84](https://github.com/NonoHM/budgetpilot/commit/0978e8405d339832a971d3690158e0066dd55b97))
* **upcoming-bills:** échéances à venir, widget and /upcoming-bills page ([#95](https://github.com/NonoHM/budgetpilot/issues/95)) ([995d1bb](https://github.com/NonoHM/budgetpilot/commit/995d1bbfb65c6862ff1d1b5e4899c38eb51e202f))


### Bug Fixes

* **forecast:** pin the detector's upper bound and apply the staleness guard to the cash-flow forecast ([#97](https://github.com/NonoHM/budgetpilot/issues/97)) ([cfab7a8](https://github.com/NonoHM/budgetpilot/commit/cfab7a80cb723b10ff7d907155c964691ad16893))
* **upcoming-bills:** stop counting stale streams as streams you have ([#99](https://github.com/NonoHM/budgetpilot/issues/99)) ([b536e81](https://github.com/NonoHM/budgetpilot/commit/b536e81c1011fced8b56360df28870162c257f5a))

## [0.4.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.3.1...budgetpilot-v0.4.0) (2026-07-31)


### ⚠ BREAKING CHANGES

* **docker:** the container runs as uid 65532 instead of the old image's system uid. A SQLite install's existing /data volume is owned by the old uid, and the new container cannot write to it. boot.mjs checks this before Prisma is ever reached and refuses to start with the exact remediation (`docker run --rm -v <volume>:/data busybox chown -R 65532:65532 /data`), rather than letting the first symptom be SQLITE_CANTOPEN. The fix runs in a helper image because this one has no chown — that is the base, not an oversight. PostgreSQL and MySQL installs are unaffected. See docs/operations.md, which also documents what replaces `docker compose exec budgetpilot sh`.

### Features

* **ci:** CVE gate at publish, daily scan of the published image, and per-release SBOM ([#89](https://github.com/NonoHM/budgetpilot/issues/89)) ([b71b95a](https://github.com/NonoHM/budgetpilot/commit/b71b95ac6f3c747c4d4a6f8c5cfde396f754c807))
* **docker:** distroless runtime image ([#85](https://github.com/NonoHM/budgetpilot/issues/85)) ([29ac8db](https://github.com/NonoHM/budgetpilot/commit/29ac8dbe3f70ad268f7ffa3542cfce9e843b956d))
* **docker:** read-only, cap-dropped, no-new-privileges runtime posture ([#86](https://github.com/NonoHM/budgetpilot/issues/86)) ([3bd5d16](https://github.com/NonoHM/budgetpilot/commit/3bd5d162177bfe495bdda8fea243214faba7075c))


### Bug Fixes

* **ci:** bound every job, and stop the Playwright install hanging on apt ([#87](https://github.com/NonoHM/budgetpilot/issues/87)) ([157ca71](https://github.com/NonoHM/budgetpilot/commit/157ca71a167bef937c7749d7adca81a377d508cb))
* **docker:** replace the shell entrypoint with a shell-free boot.mjs ([#83](https://github.com/NonoHM/budgetpilot/issues/83)) ([18f0e16](https://github.com/NonoHM/budgetpilot/commit/18f0e16f44030304683d778870e26c67d23f994e))
* **ops:** pin ollama/ollama to a fixed tag ([#81](https://github.com/NonoHM/budgetpilot/issues/81)) ([cdc7942](https://github.com/NonoHM/budgetpilot/commit/cdc7942f462f3919a6acb5c41b5f0f420db182d0))

## [0.3.1](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.3.0...budgetpilot-v0.3.1) (2026-07-31)


### Bug Fixes

* **ops:** make the documented upgrade preview work, serialize boot backfills, split the AI overlay ([#76](https://github.com/NonoHM/budgetpilot/issues/76)) ([d95a8e7](https://github.com/NonoHM/budgetpilot/commit/d95a8e7496120db8aab6c4a214cc44f45ea52196))

## [0.3.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.2.2...budgetpilot-v0.3.0) (2026-07-30)


### ⚠ BREAKING CHANGES

* **db:** category names differing only in case or accents are now one category everywhere, and rows that fold together are merged once at startup. "Courses" and "courses" were two categories and are now one; a budget on "Courses" now counts transactions pinned to "courses", where it silently ignored them before. Import buckets pointing at different bank connections or provider accounts are not merged, and net worth accounts are never merged; both are reported instead. Preview it on your own data with `npm run db:normalize-names -- --dry-run`. See docs/operations.md.

### Features

* **db:** compare import deduplication keys on an app-computed hash ([#68](https://github.com/NonoHM/budgetpilot/issues/68)) ([557dd82](https://github.com/NonoHM/budgetpilot/commit/557dd82a5537e0be0e7ac1098f839da12dbb4ad4))
* **db:** compare names on an app-computed key instead of the database collation ([#66](https://github.com/NonoHM/budgetpilot/issues/66)) ([4b407af](https://github.com/NonoHM/budgetpilot/commit/4b407af5f15e8cdd413433376f36c6634360792a))
* **db:** enforce name and fingerprint uniqueness on the app-computed keys ([#70](https://github.com/NonoHM/budgetpilot/issues/70)) ([96d82fc](https://github.com/NonoHM/budgetpilot/commit/96d82fc967a270193c0f9acb7fb629d1f91be022))
* **db:** generate a Prisma schema and a migration history per provider ([#69](https://github.com/NonoHM/budgetpilot/issues/69)) ([adbcc95](https://github.com/NonoHM/budgetpilot/commit/adbcc950318085544dfe9bd50799c1bcd6abbd33))
* **db:** generate every provider's Prisma client at build time, and prove all three ship ([#74](https://github.com/NonoHM/budgetpilot/issues/74)) ([34557e1](https://github.com/NonoHM/budgetpilot/commit/34557e17df6d58ad0c153eb8d300a74b7156f948))
* **db:** PostgreSQL and MySQL Compose overlays, and the docs for switching ([#75](https://github.com/NonoHM/budgetpilot/issues/75)) ([492431c](https://github.com/NonoHM/budgetpilot/commit/492431cf8fa0e3cf07863ffbb115799e1a53f887))
* **db:** run the full CI matrix on PostgreSQL and MySQL, and fix what it found ([#71](https://github.com/NonoHM/budgetpilot/issues/71)) ([3c0f414](https://github.com/NonoHM/budgetpilot/commit/3c0f41436d5bf7551076a73316a06bc355d859a4))
* **db:** size every column for MySQL and stop the collation deciding email identity ([#73](https://github.com/NonoHM/budgetpilot/issues/73)) ([68a9f83](https://github.com/NonoHM/budgetpilot/commit/68a9f839d57563ed5791db43ff0081b2429685f4))

## [0.2.2](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.2.1...budgetpilot-v0.2.2) (2026-07-29)


### Bug Fixes

* **csp:** stop every page reporting a blocked inline style ([#57](https://github.com/NonoHM/budgetpilot/issues/57)) ([66af241](https://github.com/NonoHM/budgetpilot/commit/66af241ccc0c7a718f81e734e4febb378bbc951e))
* **dashboard:** stream the AI advice instead of blocking the page on it ([#59](https://github.com/NonoHM/budgetpilot/issues/59)) ([d5567e8](https://github.com/NonoHM/budgetpilot/commit/d5567e8c6a760ead2ef6b5392736ee4d4c168928))
* **deps:** pin @types/node ignore rule to the actual Node runtime major ([#50](https://github.com/NonoHM/budgetpilot/issues/50)) ([90853b3](https://github.com/NonoHM/budgetpilot/commit/90853b396ee24435a5698452877b3f8bbf686844))
* **insights:** send the model euros, not raw cents, and reply in the user's language ([#55](https://github.com/NonoHM/budgetpilot/issues/55)) ([0db980d](https://github.com/NonoHM/budgetpilot/commit/0db980d6f4250d722a407fa61f7097602a413924))
* **proxy:** actually unpublish the app port behind the Caddy overlay ([#54](https://github.com/NonoHM/budgetpilot/issues/54)) ([337aa92](https://github.com/NonoHM/budgetpilot/commit/337aa9235e7350a5254d2dfa2101c02eef946bb7))

## [0.2.1](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.2.0...budgetpilot-v0.2.1) (2026-07-28)


### Bug Fixes

* **self-hosting:** make PUBLIC_INSTANCE the sole, fail-secure Secure-cookie switch ([#46](https://github.com/NonoHM/budgetpilot/issues/46)) ([123cf72](https://github.com/NonoHM/budgetpilot/commit/123cf7284ba85dc1047a46925ce3a9c3f3650d0e))

## [0.2.0](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.1.2...budgetpilot-v0.2.0) (2026-07-28)


### Features

* **setup:** re-land interactive setup script lost in the history rewrite ([#28](https://github.com/NonoHM/budgetpilot/issues/28)) ([6211d02](https://github.com/NonoHM/budgetpilot/commit/6211d024d2f5e835c2a55b845a788c9c41844d92))


### Bug Fixes

* **docker:** make ORIGIN configurable, close Docker install friction points ([#23](https://github.com/NonoHM/budgetpilot/issues/23)) ([6c6d5ed](https://github.com/NonoHM/budgetpilot/commit/6c6d5ed62c78021d0d6022d698b2c2bfef846e86))
* ship NODE_ENV=development and unstrand the CHANGELOG preamble ([#31](https://github.com/NonoHM/budgetpilot/issues/31)) ([80f3e03](https://github.com/NonoHM/budgetpilot/commit/80f3e038b455ce23fda13ce6f2d4802fdb2ddc92))
* **test:** target the logout button directly instead of page-level keyboard ([#29](https://github.com/NonoHM/budgetpilot/issues/29)) ([de08ec7](https://github.com/NonoHM/budgetpilot/commit/de08ec72fb6daed5b212d23a7c656eaf091281de))

## [0.1.2](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.1.1...budgetpilot-v0.1.2) (2026-07-27)


### Bug Fixes

* don't force-checkout the release tag on docker-publish workflow_dispatch ([4f40b54](https://github.com/NonoHM/budgetpilot/commit/4f40b54abc0d1a34e23763fdbe74313fcae95f93))
* set build-time-only env placeholders in Dockerfile builder stage ([1400c7a](https://github.com/NonoHM/budgetpilot/commit/1400c7a37b40e8c46e973284ffe66266e88968d4))

## [0.1.1](https://github.com/NonoHM/budgetpilot/compare/budgetpilot-v0.1.0...budgetpilot-v0.1.1) (2026-07-27)


### Bug Fixes

* correct previous commit — CI unit test failures were a locale bug, not a flake ([3c12baf](https://github.com/NonoHM/budgetpilot/commit/3c12baf91498bc9e454d0eb9b47ae6aad7f39715))
* exclude CHANGELOG.md from Prettier checks ([921d97a](https://github.com/NonoHM/budgetpilot/commit/921d97a3b2c1adbdb0faebfe57c0afe1451895bd))
* scope Playwright e2e to Chromium only ([7de37c6](https://github.com/NonoHM/budgetpilot/commit/7de37c6681d586778c389e88ad5f5a0d021f5a33))
