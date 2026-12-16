# v0.3: peržiūra ir patobulinimas su DI

## Įrankis

* **Claude Code** (VS Code plėtinys), modelis **Claude Opus 5.5** (`claude-opus-5-5`).
* Data: 2026-12-16.
* Ta pati DI priemonė padėjo kurti v0.1 ir v0.2 (žr. README „DI naudojimo
  atskleidimas“). Peržiūroje vertintas jau užfiksuotas v0.2 kodas
  (branch `v0.2`, commit `454bcdb`).

## Pateikta medžiaga

Užduoties formuluotė (PDF), [contracts/Marketplace.sol](../contracts/Marketplace.sol),
[frontend/src/main.js](../frontend/src/main.js),
[test/Marketplace.ts](../test/Marketplace.ts), README (modelis, ribos,
gas analizė).

## Sąveikos žurnalas

| # | Kas | Užklausa / veiksmas |
|---|---|---|
| 0 | Autorius (v0.2 metu) | „Ko reikėtų transakcijų ir gas sąnaudų analizei?“ – DI spėjo, kad `Order` struktūros sutankinimas atpigintų `placeOrder`. **Išmatavus paaiškėjo, kad spėjimas klaidingas** (`state = 0` užsakymo kūrimo metu nerašomas), naudą gautų `confirmOrder` / `cancelOrder`. Tai tapo peržiūros radiniu S2. |
| 1 | Autorius | „pradėk v0.3 su DI peržiūra“ |
| 2 | DI peržiūros užduotis | „Peržiūrėk Marketplace.sol, main.js ir testus pagal užduoties reikalavimus. Ieškok: (a) sutarties logikos spragų ir situacijų, kai lėšos gali likti užrakintos; (b) teisių tikrinimo trūkumų; (c) gas švaistymo duomenų struktūrose; (d) DApp saugumo ir klaidų apdorojimo problemų; (e) testų spragų. Kiekvienam radiniui – vieta kode, konkretus scenarijus ir pasiūlymas. Nepatvirtintų radinių nepateik kaip faktų.“ |
| 3 | DI | Radiniai D1 ir D3 patikrinti atkuriamais bandymais (žr. žemiau) prieš įtraukiant į sąrašą. |

## Pasirinktos tobulinimo kryptys

1. **Sutarties logika** – lėšų užrakinimas, kai dalyvis neatlieka veiksmo.
2. **Gas ir duomenų struktūra** – `Order` saugyklos išdėstymas.
3. **DApp saugumas ir klaidų apdorojimas.**
4. **Testai** – bendra apskaitos invarianto patikra.

## Radiniai ir sprendimai

| ID | Kryptis | Radinys | DI pasiūlymas | Sprendimas |
|---|---|---|---|---|
| S1 | Logika | Jei kurjeris nepristato (`Confirmed`) arba pirkėjas nepatvirtina gavimo (`Delivered`), lėšos sutartyje lieka **neribotai** – niekas negali jų atsiimti. | Terminai: pirkėjas gali susigrąžinti pinigus, jei prekė nepristatyta per 7 d. nuo patvirtinimo; pardavėjas gali atsiimti mokėjimą, jei pirkėjas nereaguoja 3 d. po pristatymo. | **Priimta** |
| S2 | Gas | `Order.state` (1 B) užima atskirą slot'ą, todėl `confirmOrder` rašo du tuščius slot'us (courier + state, ~2 × 22 100 gas), o `cancelOrder` / `rejectOrder` – tuščią state slot'ą. | Sudėti `buyer` (20 B) + `state` (1 B) + `updatedAt` (8 B) į vieną slot'ą: būsenos keitimas taps „ne 0 → ne 0“ (~5 000), o S1 reikalingas laikas nekainuos papildomo slot'o. | **Priimta** |
| S3 | Gas | `amount` (uint256) užima visą slot'ą. | `amount` → `uint96` ir supakuoti. | **Atmesta** |
| S4 | Saugumas | `withdraw()` siunčia ETH per `call`. | Pridėti OpenZeppelin `ReentrancyGuard`. | **Atmesta** |
| S5 | Teisės | Pardavėjas nekeičiamas (`immutable`). | Leisti perduoti pardavėjo teises (`Ownable2Step`). | **Atmesta** |
| S6 | Logika | `setProductActive` išsiunčia įvykį net jei reikšmė nepasikeitė. | Atmesti veiksmą be pokyčio. | **Atmesta** |
| D1 | DApp saugumas | **XSS**: prekės pavadinimas be ekranavimo įterpiamas į transakcijos būsenos `innerHTML` (`runTx` etiketė). Pardavėjas gali paskelbti prekę, kurios pavadinimas yra HTML/JS, ir jis bus įvykdytas pirkėjo naršyklėje paspaudus „Užsakyti“. | Ekranuoti etiketę `runTx` viduje. | **Priimta** |
| D2 | DApp klaidos | Nepavykus nuskaityti duomenų (pvz. mazgas trumpam nepasiekiamas), klaidos juosta lieka net vėliau sėkmingai nuskaičius. | Paslėpti duomenų klaidą po sėkmingo nuskaitymo. | **Priimta** |
| D3 | DApp klaidos | Neigiama kaina formoje (`-1`) praeina `parseEther` ir baigiasi technine ethers klaida „value out-of-bounds“. (Nulinę kainą ir tuščią pavadinimą jau atmeta sutartis su suprantama žinute – patikslinta po palyginimo.) | Patikrinti formą prieš siunčiant ir rodyti suprantamą žinutę. | **Priimta** |
| D4 | DApp klaidos | Paleidus mazgą iš naujo MetaMask naudoja seną *nonce*, o vartotojas mato tik techninę žinutę. | Atpažinti *nonce* klaidą ir parodyti, ką daryti. | **Priimta** |
| D5 | DApp | `contract.json` `chainId` netikrinamas – sąsaja galėtų bandyti naudoti kito tinklo adresą. | Patikrinti `chainId` įkeliant. | **Priimta** |
| D6 | DApp | Sąsaja parašyta be karkaso. | Perrašyti su React + TypeScript. | **Atmesta** |
| T1 | Testai | Po atmestų veiksmų testai tikrina tik pasirinktus laukus; apskaitos lygybė (balansas = užrakinta + priskirta) tikrinama tik viename scenarijuje. | Atsitiktinių veiksmų sekos testas: po kiekvieno žingsnio tikrinamas invariantas, o po atmesto veiksmo – kad visa būsena nepakito. | **Priimta** |
| T2 | Testai | – (kartu su S1) | Terminų ribiniai atvejai: likus 1 s iki termino ir lygiai termino momentu. | **Priimta** |

### Atkuriami bandymai prieš pakeitimus (v0.2 kodas)

**D1 – XSS.** Vietinis mazgas + `npm run deploy:local` + `npm run dev`.

1. Pardavėjo paskyra: forma „Nauja prekė“, pavadinimas
   `<img src=x onerror="window.__xss=(window.__xss||0)+1">`, kaina `0.01`.
2. Pirkėjo paskyra: prie šios prekės spausti **Užsakyti**.
3. Naršyklės konsolėje: `window.__xss`.

Rezultatas v0.2 (automatizuota naršyklė, Chrome + Playwright): prekės kortelėje
pavadinimas rodomas kaip tekstas (ekranuotas), bet **kodas įvykdomas**
transakcijos būsenos juostoje – po pardavėjo paskelbimo `__xss = 3`, po
pirkėjo „Užsakyti“ `__xss = 6`, juostoje atsiranda `<img>` elementas. Vietoje
`window.__xss` galėtų būti bet koks JS (pvz. pakeisti kurjerio adresą
formoje prieš pardavėjui pasirašant).

**D3 – neigiama kaina.** `parseEther("-1")` grąžina `-1000000000000000000n`,
`listProduct("X", -1n)` baigiasi `INVALID_ARGUMENT: value out-of-bounds` dar
prieš piniginę.

### Atmestų pasiūlymų pagrindimas

* **S3 (`uint96 amount`).** Sutaupytų vieną slot'ą `placeOrder` metu, bet
  mokėjimo suma yra užrakintų lėšų apskaita: siaurinant tipą reikėtų riboti
  kainą `listProduct` ir pasikliauti, kad šis apribojimas niekada nebus
  apeitas, kitaip suma tyliai nusikirptų. Sutarčiai, laikančiai pinigus,
  pasirenkamas aiškumas, o ne ~20 000 gas viename veiksme.
* **S4 (`ReentrancyGuard`).** `withdraw()` jau laikosi
  *checks-effects-interactions*: suma nunulinama prieš pervedimą. Tai
  įrodo v0.2 testas „pakartotinis įėjimas (reentrancy) į withdraw
  nepavyksta“ su puolėjo sutartimi `ReentrantBuyer`. Apsauga pridėtų
  papildomą saugyklos rašymą kiekvienam atsiėmimui be naujos naudos.
* **S5 (pardavėjo perdavimas).** Modelyje pardavėjas yra sutartį įdiegusi
  šalis; perdavimo scenarijaus nėra, o kiekvienas naujas teisių keitimo
  kelias – papildoma atakos vieta. `immutable` taip pat pigesnis.
* **S6.** Nekenksminga: įvykis be pokyčio nieko neiškraipo, o papildoma
  klaida tik apsunkintų sąsają.
* **D6 (React).** Funkcinės naudos šiai apimčiai nėra; perrašymas padidintų
  pakeitimų kiekį ir apsunkintų v0.2 / v0.3 palyginimą.

## Įgyvendinimas

| Commit | Radiniai | Kas pakeista |
|---|---|---|
| `71e02ed` | – | Šios peržiūros išvados (prieš kodo pakeitimus) |
| `bcbfe9d` | S1, S2 | `Order { buyer, state, updatedAt, courier, productId, amount }`; `DELIVERY_PERIOD = 7 d.`, `RECEIPT_PERIOD = 3 d.`; `refundUndelivered`, `claimPayment`, `deadlineOf`; būsena `Refunded`; klaida `DeadlineNotReached` |
| `d28f759` | T1, T2 | [test/Timeouts.ts](../test/Timeouts.ts) (13), [test/Invariants.ts](../test/Invariants.ts) (1) |
| `6f70ce7` | D1 | `runTx` etiketė ekranuojama |
| `8712ac2` | D2–D5 | Formos patikra, *nonce* užuomina, `chainId` patikra, duomenų klaidos paslėpimas |
| `96853d0` | S1 (DApp) | Stulpelis „Terminas“, mygtukai „Susigrąžinti pinigus“ / „Atsiimti be patvirtinimo“, `npm run time` |

v0.2 testų failas [test/Marketplace.ts](../test/Marketplace.ts) **nepakeistas**
(`git diff v0.2 v0.3 -- test/Marketplace.ts` tuščias) – tai bendras abiejų
versijų palyginimo pagrindas.

## Pasiūlymų teisingumo patikra

* **S1 / T2 – testai.** 13 terminų testų: likus 1 s iki termino
  (`setNextBlockTimestamp(deadline - 1)`) veiksmas atmetamas su
  `DeadlineNotReached(deadline)`, lygiai termino momentu – leidžiamas; teisės
  (tik pirkėjas / tik pardavėjas); po `refundUndelivered` / `claimPayment`
  mokėjimas antrą kartą nepriskiriamas.
* **S2 – atkuriamas matavimas** `npm run gas` abiejose versijose (lentelė
  žemiau): `confirmOrder` −18 711 gas, `cancelOrder` −18 794 gas, kaip ir
  prognozuota (vienas „0 → ne 0“ rašymas mažiau ≈ 22 100 − 5 000).
* **T1 – testo jautrumo patikra (mutacija).** Laikinai pašalinus
  `inState(Delivered)` iš `claimPayment` (mokėjimą galima priskirti antrą
  kartą), invarianto testas krenta:
  `AssertionError: expected 400000000000000000 to equal 500000000000000000`
  (sutartyje 0.4 ETH, o užrakinta + priskirta – 0.5 ETH). Grąžinus kodą –
  praeina. Pirmoji testo versija rado tik 19 sėkmingų veiksmų ir nepasiekė
  visų būsenų – tai pataisyta (geresnis generatorius, pusė žingsnių
  „vedami“), dabar 102 sėkmingi / 121 atmestas, pasiektos visos galutinės
  būsenos.
* **D1–D5 – atkuriami bandymai naršyklėje** (Chrome + Playwright, piniginė
  imituojama Hardhat atrakintomis paskyromis; tas pats scenarijus paleistas
  su v0.2 ir v0.3 `main.js`):

| Bandymas | v0.2 | v0.3 |
|---|---|---|
| D1: prekė `<img src=x onerror=…>`, pirkėjas spaudžia „Užsakyti“ | **kodas įvykdytas** (`__xss = 6`, `<img>` būsenos juostoje) | neįvykdytas (`__xss = 0`), rodomas kaip tekstas |
| D2: RPC nepasiekiamas → vėl veikia | klaidos juosta lieka | juosta paslepiama |
| D3: kaina `-1` | „value out-of-bounds“ | „Kaina turi būti didesnė už 0.“ |
| D3: kaina `0`, pavadinimas iš tarpų | atmeta sutartis (suprantama žinute) | sustabdoma prieš siunčiant |
| D4: piniginė grąžina „Nonce too high“ | „could not coalesce error“ | paaiškinimas, ką daryti MetaMask |
| D5: `contract.json` su `chainId` 11155111 | įspėjimo nėra | įspėjimas, sąsaja nerodoma |
| Visas v0.2 DApp scenarijus (19 žingsnių) | praeina | praeina |
| Terminų eiga su `npm run time` | – | per anksti – atmesta; po 8 d. grąžinimas ir atsiėmimas veikia |

D4 klaidos forma imituota; tikros MetaMask klaidos tekstas gali skirtis, todėl
atpažįstamas bet kuris klaidos laukas su žodžiu „nonce“. Tikroje MetaMask
v0.3 dalis dar turi būti patikrinta rankiniu būdu (README 10 sk.).

## v0.2 ir v0.3 palyginimas

Pradinės sąlygos: švarus Hardhat tinklas (chain ID 31337), tos pačios
paskyros, tas pats diegimo / gas scenarijus. v0.2 paleista atskirame
`git worktree` iš branch `v0.2` (commit `454bcdb`).

| Matas | v0.2 | v0.3 |
|---|---|---|
| `test/Marketplace.ts` (tie patys 31 testai) | 31 passing | 31 passing |
| Visi testai | 31 | 45 (+13 terminų, +1 invarianto) |
| Sutarties diegimas, gas | 1 300 736 | 1 589 849 (+22 %) |
| `confirmOrder`, gas | 72 853 | 54 142 (−26 %) |
| `cancelOrder`, gas | 75 078 | 56 284 (−25 %) |
| Pilna sėkminga eiga (užsakymas → gavimas), gas | 267 403 | 245 604 (−8 %) |
| Lėšos užrakinamos neribotai, jei kurjeris / pirkėjas neveikia | taip | ne (7 d. / 3 d.) |
| XSS per prekės pavadinimą | yra | nėra |

### Išvada

**Pagerėjo:**
* lėšos nebegali likti užrakintos neribotai – abu „neveikiančio dalyvio“
  atvejai turi išeitį, patikrinta ribiniais testais;
* XSS spraga DApp pašalinta;
* klaidų pranešimai suprantamesni (neigiama kaina, *nonce*, kitas tinklas,
  mazgo atsigavimas);
* dažniausi būsenos keitimai pigesni (`confirmOrder`, `cancelOrder` ~25 %,
  visa eiga −8 %);
* testai stipresni: invarianto testas tikrina visą būseną po kiekvieno
  atmesto veiksmo ir pagauna įterptą klaidą.

**Nepasikeitė:** visi 31 v0.2 testai praeina be pakeitimų; pagrindinis
scenarijus, teisės ir *pull payment* modelis tie patys.

**Pablogėjo / kompromisai:**
* diegimas brangesnis 22 %, `markDelivered` +374, `withdraw` +67 gas;
* `claimPayment` perkelia dalį pasitikėjimo: jei kurjeris neteisingai
  pažymi pristatymą ir pirkėjas per 3 d. nereaguoja, pinigai atitenka
  pardavėjui (v0.2 be pirkėjo patvirtinimo pardavėjas negaudavo nieko);
* sutartis ir sąsaja sudėtingesnės (nauja būsena, du nauji veiksmai, laiko
  logika).
