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
| D3 | DApp klaidos | Neigiama kaina formoje (`-1`) praeina `parseEther` ir baigiasi technine ethers klaida „value out-of-bounds“; pavadinimas iš tarpų praeina HTML `required`. | Patikrinti formą prieš siunčiant ir rodyti suprantamą žinutę. | **Priimta** |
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
