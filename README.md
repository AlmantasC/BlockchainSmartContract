# Prekių pirkimo ir pristatymo išmanioji sutartis (DApp)

VU *Blokų grandinių technologijos*, 4-oji praktinė užduotis (2026).
Išmanioji sutartis (Solidity) ir decentralizuota aplikacija, valdanti prekės
pardavimą, mokėjimo laikymą sutartyje (*escrow*) ir pristatymą per kurjerį.

## 1. Sprendžiama problema

Pirkėjas ir pardavėjas vienas kitu nepasitiki: pirkėjas nenori mokėti prieš
gaudamas prekę, pardavėjas nenori siųsti prekės negavęs mokėjimo. Išmanioji
sutartis veikia kaip neutralus tarpininkas:

* pirkėjo mokėjimas užrakinamas sutartyje užsakymo metu;
* pardavėjas jį gali atsiimti tik tada, kai pirkėjas patvirtina gavęs prekę;
* kol pardavėjas užsakymo nepatvirtino, pirkėjas gali jį atšaukti ir atgauti
  visą sumą.

Visos taisyklės (kas, kada ir ką gali daryti) tikrinamos pačioje sutartyje, o
kiekvienas būsenos pokytis užregistruojamas įvykiu (*event*).

## 2. Dalyviai ir jų teisės

| Dalyvis | Kas tai | Ką gali daryti |
|---|---|---|
| **Pardavėjas** (*seller*) | Sutartį įdiegusi paskyra | Skelbti prekes ir kainas; patvirtinti užsakymą ir paskirti kurjerį; atmesti užsakymą; **pasibaigus gavimo terminui** gauti mokėjimą be pirkėjo patvirtinimo; atsiimti priklausančias lėšas |
| **Pirkėjas** (*buyer*) | Bet kuri paskyra, išskyrus pardavėją | Užsakyti prekę ir sumokėti; atšaukti dar nepatvirtintą užsakymą; patvirtinti prekės gavimą; **pasibaigus pristatymo terminui** susigrąžinti pinigus; atsiimti grąžintas lėšas |
| **Kurjeris** (*courier*) | Pardavėjo konkrečiam užsakymui paskirta paskyra | Pažymėti, kad *jam paskirtas* užsakymas pristatytas |
| Pašalinis | Bet kuri kita paskyra | Tik skaityti duomenis; visi būseną keičiantys veiksmai atmetami |

Vienas adresas tame pačiame užsakyme negali atlikti kelių vaidmenų: pardavėjas
negali pirkti savo prekės, kurjeriu negali būti nei pardavėjas, nei to
užsakymo pirkėjas.

## 3. Užsakymo būsenos

```
                 confirmOrder(courier)          markDelivered()          confirmReceipt()
   ┌─────────┐  ───────────────────────► ┌───────────┐ ─────────────► ┌───────────┐ ─────────────► ┌───────────┐
   │ Created │                           │ Confirmed │                │ Delivered │                │ Completed │
   └─────────┘                           └───────────┘                └───────────┘ ─────────────► └───────────┘
      │    │                                   │                          claimPayment()
      │    │                                   │                          (pardavėjas, po 3 d.)
      │    │                                   └── refundUndelivered() (pirkėjas, po 7 d.) ──► Refunded
      │    └── cancelOrder() (pirkėjas) ──► Cancelled
      └─────── rejectOrder() (pardavėjas) ─► Rejected
```

| Būsena | Reikšmė | Kur yra pinigai |
|---|---|---|
| `Created` | Pirkėjas užsakė ir sumokėjo | Užrakinti sutartyje |
| `Confirmed` | Pardavėjas patvirtino ir paskyrė kurjerį | Užrakinti sutartyje |
| `Delivered` | Kurjeris pažymėjo pristatymą | Užrakinti sutartyje |
| `Completed` | Pirkėjas patvirtino gavimą (**galutinė**) | Priskirti pardavėjui, atsiimami `withdraw()` |
| `Cancelled` | Pirkėjas atšaukė iki patvirtinimo (**galutinė**) | Priskirti pirkėjui, atsiimami `withdraw()` |
| `Rejected` | Pardavėjas atmetė iki patvirtinimo (**galutinė**) | Priskirti pirkėjui, atsiimami `withdraw()` |
| `Refunded` | Kurjeris nepristatė per 7 d., pirkėjas susigrąžino (**galutinė**, v0.3) | Priskirti pirkėjui, atsiimami `withdraw()` |

**Terminai (v0.3).** Kiekvienas užsakymas saugo paskutinio būsenos pokyčio
laiką (`updatedAt`, bloko laikas). Jei užsakymas `Confirmed` ilgiau nei
`DELIVERY_PERIOD = 7 d.`, pirkėjas gali susigrąžinti pinigus; jei `Delivered`
ilgiau nei `RECEIPT_PERIOD = 3 d.`, pardavėjas gali gauti mokėjimą be pirkėjo
patvirtinimo. Iki termino veiksmas atmetamas klaida `DeadlineNotReached`.

Iš galutinės būsenos pereiti niekur negalima, todėl to paties užsakymo
mokėjimas negali būti priskirtas antrą kartą.

## 4. Pagrindiniai veiksmai (sutarties funkcijos)

| # | Veiksmas | Funkcija | Kas gali | Sąlygos |
|---|---|---|---|---|
| 1 | Prekės ir kainos paskelbimas | `listProduct(name, price)` | pardavėjas | pavadinimas netuščias, kaina > 0 wei |
| 2 | Užsakymas ir apmokėjimas | `placeOrder(productId)` + `msg.value` | ne pardavėjas | prekė egzistuoja ir aktyvi; `msg.value` **tiksliai lygus** kainai |
| 3 | Patvirtinimas ir kurjerio paskyrimas | `confirmOrder(orderId, courier)` | pardavėjas | būsena `Created`; kurjeris ≠ 0, ≠ pardavėjas, ≠ pirkėjas |
| 4 | Pristatymo pažymėjimas | `markDelivered(orderId)` | paskirtas kurjeris | būsena `Confirmed` |
| 5 | Gavimo patvirtinimas | `confirmReceipt(orderId)` | to užsakymo pirkėjas | būsena `Delivered`; suma priskiriama pardavėjui |
| 6 | Atšaukimas | `cancelOrder(orderId)` | to užsakymo pirkėjas | būsena `Created`; suma priskiriama pirkėjui |
| 7 | Atmetimas | `rejectOrder(orderId)` | pardavėjas | būsena `Created`; suma priskiriama pirkėjui |
| 8 | Lėšų atsiėmimas | `withdraw()` | bet kas, kam priskirta lėšų | priskirta suma > 0 |
| 9 | Grąžinimas, kai nepristatyta laiku | `refundUndelivered(orderId)` | to užsakymo pirkėjas | būsena `Confirmed`; praėjo 7 d. nuo patvirtinimo; suma priskiriama pirkėjui |
| 10 | Mokėjimas, kai pirkėjas nereaguoja | `claimPayment(orderId)` | pardavėjas | būsena `Delivered`; praėjo 3 d. nuo pristatymo; suma priskiriama pardavėjui |
| – | Prekės išjungimas / įjungimas | `setProductActive(productId, active)` | pardavėjas | prekė egzistuoja |

Skaitymo funkcijos: `seller()`, `productCount()`, `orderCount()`,
`getProduct(id)`, `getOrder(id)`, `pendingWithdrawals(address)`,
`deadlineOf(id)` (aktyvus terminas arba 0), `DELIVERY_PERIOD`, `RECEIPT_PERIOD`.

**Mokėjimo suma.** Priimama tik tiksliai prekės kaina wei vienetais (kaina
užfiksuojama užsakyme, todėl vėlesnis kainos pakeitimas jau sudarytų užsakymų
nepaveikia). Per maža ar per didelė suma atmetama – taip nereikia grąžinti
permokos.

**Lėšų išmokėjimas – *pull payment*.** Sutartis niekam pati ETH nesiunčia
proceso metu: užbaigus, atšaukus ar atmetus užsakymą suma tik *priskiriama*
gavėjui (`pendingWithdrawals`), o gavėjas ją atsiima `withdraw()`. Prieš
pervedimą priskirta suma nustatoma į 0 (*checks–effects–interactions*), todėl
pakartotinis ar *reentrancy* atsiėmimas neįmanomas, o kiekvienas gali atsiimti
tik savo lėšas.

## 5. Sekų diagrama

```mermaid
sequenceDiagram
    autonumber
    actor S as Pardavėjas
    actor B as Pirkėjas
    actor C as Kurjeris
    participant SC as Sutartis (escrow)

    S->>SC: listProduct(name, price)
    SC-->>S: event ProductListed

    B->>SC: placeOrder(productId) + price ETH
    Note over SC: ETH užrakinamas,<br/>būsena = Created
    SC-->>B: event OrderPlaced

    alt Pirkėjas atšaukia (kol Created)
        B->>SC: cancelOrder(orderId)
        Note over SC: Cancelled,<br/>pending[pirkėjas] += price
        B->>SC: withdraw()
        SC-->>B: grąžinami ETH
    else Pardavėjas atmeta (kol Created)
        S->>SC: rejectOrder(orderId)
        Note over SC: Rejected,<br/>pending[pirkėjas] += price
        B->>SC: withdraw()
        SC-->>B: grąžinami ETH
    else Pardavėjas patvirtina
        S->>SC: confirmOrder(orderId, courier)
        Note over SC: Confirmed
        SC-->>C: event OrderConfirmed
        alt Kurjeris nepristato per 7 d.
            B->>SC: refundUndelivered(orderId)
            Note over SC: Refunded,<br/>pending[pirkėjas] += price
            B->>SC: withdraw()
            SC-->>B: grąžinami ETH
        else Kurjeris pristato
            C->>SC: markDelivered(orderId)
            Note over SC: Delivered
            alt Pirkėjas patvirtina gavimą
                B->>SC: confirmReceipt(orderId)
            else Pirkėjas nereaguoja 3 d.
                S->>SC: claimPayment(orderId)
            end
            Note over SC: Completed,<br/>pending[pardavėjas] += price
            S->>SC: withdraw()
            SC-->>S: išmokami ETH
        end
    end
```

**Paaiškinimas.**
1–2. Pardavėjas paskelbia prekę su kaina (wei).
3–5. Pirkėjas užsako prekę ir kartu perveda tikslią kainą; pinigai lieka
sutartyje, užsakymas tampa `Created`.
Toliau galimos trys šakos:

* **Atšaukimas** – kol pardavėjas nepatvirtino, pirkėjas atšaukia užsakymą,
  o suma priskiriama jam ir atsiimama `withdraw()`.
* **Atmetimas** – pardavėjas gali atsisakyti vykdyti užsakymą (pvz. prekės
  nebeturi); pirkėjas atgauna pinigus tuo pačiu būdu.
* **Sėkminga eiga** – pardavėjas patvirtina užsakymą ir paskiria kurjerį;
  tik tas kurjeris gali pažymėti pristatymą; tik pirkėjas gali patvirtinti
  gavimą. Tada suma priskiriama pardavėjui ir jis ją atsiima.
* **Terminai (v0.3)** – jei kurjeris per 7 d. nepažymi pristatymo, pirkėjas
  susigrąžina pinigus; jei pirkėjas per 3 d. po pristatymo nepatvirtina
  gavimo, pardavėjas gauna mokėjimą be jo patvirtinimo.

## 6. Ką užtikrina sutartis ir kokios lieka prielaidos

**Sutartis užtikrina:**

* kiekvieną veiksmą gali atlikti tik tam teisę turintis dalyvis
  (pardavėjas / to užsakymo pirkėjas / to užsakymo kurjeris);
* veiksmai vykdomi tik nustatyta tvarka – būsenos neperšokamos ir negrįžtama;
* atmestas veiksmas (`revert`) nepakeičia jokių duomenų ar balansų;
* sumokėta tiksli suma; pinigai laikomi sutartyje, kol užsakymas pasiekia
  galutinę būseną;
* kiekvieno užsakymo suma priskiriama lygiai vieną kartą ir lygiai vienam
  gavėjui; svetimų lėšų atsiimti negalima;
* sutarties balansas = užrakintos aktyvių užsakymų sumos + dar neatsiimtos
  priskirtos sumos.

**Prielaidos ir apribojimai:**

* **Fizinio pasaulio sutartis nemato.** Pristatymas ir gavimas yra tik
  dalyvių patvirtinimai. Kurjeris gali pažymėti pristatymą neatvežęs prekės,
  o pirkėjas – nepatvirtinti gavimo ją gavęs. Sutartis apsaugo nuo to, kad
  kas nors kitas veiktų jų vardu, bet ne nuo jų pačių nesąžiningumo.
* **Jei dalyvis neatlieka savo veiksmo:**
  * pardavėjas nepatvirtina užsakymo → pirkėjas bet kada gali atšaukti ir
    atgauti pinigus (neprarandama nieko);
  * kurjeris nepažymi pristatymo → po 7 d. pirkėjas gali susigrąžinti
    pinigus (`refundUndelivered`); kol pirkėjas to nepadarė, pavėlavęs
    kurjeris dar gali pažymėti pristatymą;
  * pirkėjas nepatvirtina gavimo → po 3 d. pardavėjas gali gauti mokėjimą
    (`claimPayment`).

  v0.2 šiais dviem atvejais lėšos likdavo užrakintos neribotai; terminai
  pridėti v0.3 po DI peržiūros ([docs/ai-review.md](docs/ai-review.md), S1).
* **Terminai perkelia dalį pasitikėjimo.** Jei kurjeris pažymi pristatymą
  neatvežęs prekės, o pirkėjas per 3 d. nereaguoja, pardavėjas gauna
  pinigus. Pirkėjas turi stebėti užsakymą; ginčų sprendimo (arbitro) sutartis
  neturi. Laikas imamas iš bloko (`block.timestamp`), kurį bloko kūrėjas gali
  paslinkti keliomis sekundėmis – dienų skalės terminams tai nereikšminga.
* Kurjerio atlygis už pristatymą sutartyje neapskaitomas (laikoma, kad
  pardavėjas su kurjeriu atsiskaito ne grandinėje).
* Prekės aprašas saugomas tik kaip tekstas; atsargų kiekis nesekamas –
  pardavėjas pats išjungia prekę (`setProductActive`) arba atmeta užsakymą.
* Visi duomenys grandinėje vieši – kiekvienas mato užsakymus, sumas ir adresus.

## 7. Paleidimas

**Naudotos versijos:** Node.js 26.14, npm 11.21, Hardhat 3.25,
`@nomicfoundation/hardhat-toolbox-mocha-ethers` 4.0, ethers 6.17,
Solidity 0.8.28 (optimizatorius įjungtas, 200 runs), TypeScript 6.0,
Vite 8.4, MetaMask naršyklės plėtinys.

**Vietinis tinklas:** RPC `http://127.0.0.1:8545`, chain ID `31337`.

```bash
# 1. Priklausomybės
npm install

# 2. Testai (naudoja atskirą, atmintyje veikiantį tinklą)
npx hardhat test

# 3. Vietinis mazgas – 1 terminalas, palikti veikti
npm run node

# 4. Sutarties diegimas + pradinės prekės – 2 terminalas
npm run deploy:local

# 5. DApp – 2 terminalas, atidaryti http://localhost:5173
npm run dev

# Terminų demonstracijai: prasukti mazgo laiką 8 d. (DAYS=2 npm run time – kitas kiekis)
npm run time
```

### Kaip DApp gauna sutarties adresą ir ABI

[scripts/deploy.ts](scripts/deploy.ts) po diegimo įrašo `{ chainId, address, abi }`
į `frontend/public/contract.json` (ir `deployments/localhost.json`). DApp šį
failą nuskaito paleidimo metu (`fetch("/contract.json")`). Failas generuojamas,
todėl į repozitoriją nekeliamas. Jei adresu sutarties nėra (pvz. mazgas
paleistas iš naujo be diegimo), DApp parodo klaidą su nurodymu.

### MetaMask paruošimas

1. MetaMask → *Add network manually*:
   * Network name: `Hardhat Local`
   * RPC URL: `http://127.0.0.1:8545`
   * Chain ID: `31337`
   * Currency symbol: `ETH`

   (Arba DApp mygtukas **Perjungti tinklą** pasiūlo tinklą pridėti automatiškai.)
2. *Import account* – importuoti 4 paskyras, kurių privačius raktus
   `npm run node` atspausdina paleidimo metu (Account #0–#3). Tai viešai
   žinomi testiniai raktai – **niekada nenaudoti tikrame tinkle**; į
   repozitoriją jie nekeliami.

| # | Vaidmuo | Adresas |
|---|---|---|
| 0 | Pardavėjas (diegia sutartį) | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` |
| 1 | Pirkėjas | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` |
| 2 | Kurjeris | `0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC` |
| 3 | Pašalinis (neleistiniems veiksmams) | `0x90F79bf6EB2c4f870365E785982E1f101E93b906` |

### Pradėti iš naujo nuo pradinės būsenos

1. Sustabdyti `npm run node` (Ctrl+C) ir paleisti iš naujo.
2. `npm run deploy:local`.
3. MetaMask → *Settings → Advanced → Clear activity tab data* (kiekvienai
   naudotai paskyrai), kitaip MetaMask naudos seną *nonce* ir transakcijos
   nepavyks.
4. Perkrauti DApp puslapį.

## 8. DApp

### Sąsajos veiksmai ir sutarties funkcijos

| GUI veiksmas | Kas mato | Sutarties funkcija |
|---|---|---|
| **Prisijungti su MetaMask** | visi | `eth_requestAccounts` (piniginė) |
| Prekių sąrašas, užsakymų lentelė, terminai, balansai | prisijungę | `productCount`, `getProduct`, `orderCount`, `getOrder`, `deadlineOf`, `pendingWithdrawals`, `seller` (skaitymas, `eth_call`) |
| **Užsakyti** (prekės kortelė) | ne pardavėjas | `placeOrder(productId)` + `value = price` |
| **Paskelbti** (forma „Nauja prekė“) | pardavėjas | `listProduct(name, price)` |
| **Išjungti / Įjungti** (prekės kortelė) | pardavėjas | `setProductActive(productId, active)` |
| **Patvirtinti** + kurjerio adresas | pardavėjas, būsena *Sukurtas* | `confirmOrder(orderId, courier)` |
| **Atmesti** | pardavėjas, būsena *Sukurtas* | `rejectOrder(orderId)` |
| **Atšaukti** | to užsakymo pirkėjas, *Sukurtas* | `cancelOrder(orderId)` |
| **Pažymėti pristatytą** | paskirtas kurjeris, *Patvirtintas* | `markDelivered(orderId)` |
| **Patvirtinti gavimą** | to užsakymo pirkėjas, *Pristatytas* | `confirmReceipt(orderId)` |
| **Susigrąžinti pinigus** | to užsakymo pirkėjas, *Patvirtintas*, terminas baigėsi | `refundUndelivered(orderId)` |
| **Atsiimti be patvirtinimo** | pardavėjas, *Pristatytas*, terminas baigėsi | `claimPayment(orderId)` |
| **Atsiimti** (Mano priskirtos lėšos) | kas turi lėšų | `withdraw()` |

Mygtukai rodomi pagal paskyros vaidmenį ir užsakymo būseną, bet tai tik
patogumas: teisės tikrinamos sutartyje. Pažymėjus **„Rodyti visus
veiksmus“** matomi visi mygtukai, todėl galima pabandyti neleistiną veiksmą
(pvz. pašalinio paskyra žymi pristatymą) ir pamatyti, kad sutartis jį atmeta.

### Elgsena

* **Tinklas.** Rodomas chain ID; kitas tinklas pažymimas raudonai, rodomas
  įspėjimas ir mygtukas **Perjungti tinklą** (`wallet_switchEthereumChain`,
  jei tinklo nėra – `wallet_addEthereumChain`). Pakeitus tinklą puslapis
  perkraunamas.
* **Paskyros keitimas.** `accountsChanged` metu atnaujinama paskyra, vaidmuo,
  duomenys ir galimi veiksmai.
* **Transakcijos eiga.** „Patvirtinkite transakciją MetaMask piniginėje…“ →
  „Išsiųsta 0x…, laukiama įtraukimo į bloką…“ → „Patvirtinta bloke #N“.
  Kol transakcija vyksta, mygtukai išjungti. Rezultatas parodomas tik
  atnaujinus duomenis.
* **Klaidos.** Atmetus piniginėje – „transakcija atšaukta piniginėje“.
  Sutarties atmestas veiksmas dekoduojamas pagal *custom error* į
  suprantamą žinutę (pvz. „sutartis atmetė veiksmą – pristatymą gali
  pažymėti tik paskirtas kurjeris“). Tokiu atveju MetaMask langas net
  neatsidaro, nes klaida aptinkama jau `eth_estimateGas` metu.
* **Atnaujinimas.** Duomenys perskaitomi po kiekvienos transakcijos ir
  kiekvieno naujo bloko, todėl matomi ir kitų dalyvių veiksmai.
* **Terminai (v0.3).** Stulpelyje „Terminas“ rodoma aktyvaus termino data ir
  kiek liko arba „baigėsi“. Lyginama su paskutinio bloko laiku (ne
  kompiuterio laikrodžiu), todėl veikia ir prasukus laiką `npm run time`.
* **Formos ir klaidos (v0.3).** Neigiama / nulinė kaina ir tuščias
  pavadinimas sustabdomi prieš siunčiant; *nonce* klaida paaiškinama;
  `contract.json` kito tinklo atveju rodomas įspėjimas; duomenų skaitymo
  klaida paslepiama, kai mazgas vėl pasiekiamas.

### Ekranvaizdžiai

| | |
|---|---|
| Prieš prisijungiant ![](docs/screenshots/01-prisijungimas.png) | Pirkėjas: užsakymas ir atšaukimas ![](docs/screenshots/02-pirkejas.png) |
| Pardavėjas: patvirtinimas, nauja prekė ![](docs/screenshots/03-pardavejas.png) | Neleistinas veiksmas atmestas sutarties ![](docs/screenshots/04-neleistinas-veiksmas.png) |
| Užbaigta eiga, lėšos atsiimtos ![](docs/screenshots/05-uzbaigta.png) | Mobilus vaizdas ![](docs/screenshots/06-mobilus.png) |
| Terminai: prasukus 8 d. – „baigėsi“, mygtukas „Susigrąžinti pinigus“ ![](docs/screenshots/07-terminai.png) | |

## 9. Projekto struktūra

```
contracts/Marketplace.sol              išmanioji sutartis
contracts/test/ReentrantBuyer.sol      pagalbinė sutartis reentrancy testui
scripts/deploy.ts                      diegimas + pradiniai duomenys
scripts/gas-analysis.ts                gas sąnaudų analizė
scripts/skip-time.ts                   vietinio mazgo laiko prasukimas (terminams)
test/Marketplace.ts                    pagrindiniai testai (v0.2, nepakeisti)
test/Timeouts.ts                       terminų testai (v0.3)
test/Invariants.ts                     atsitiktinės veiksmų sekos invarianto testas (v0.3)
docs/ai-review.md                      DI peržiūra, sprendimai, v0.2 / v0.3 palyginimas
frontend/index.html                    DApp sąsaja
frontend/src/main.js                   DApp logika (ethers.js + MetaMask)
frontend/src/style.css                 stiliai
hardhat.config.ts                      Hardhat konfigūracija
```

## 10. Testavimas

### Automatiniai sutarties testai

`npx hardhat test` – **45 passing** (31 v0.2 + 14 v0.3):

| Grupė | Kas tikrinama |
|---|---|
| Diegimas ir prekės | pardavėjo adresas, prekės paskelbimas ir įvykis, ne pardavėjas negali skelbti |
| Sėkminga eiga | pilna eiga su įvykiais, būsenomis ir ETH balansais (pirkėjas → sutartis → pardavėjas) |
| Neleistini veiksmai / Teisės | svetimos paskyros negali patvirtinti, atmesti, atšaukti, pažymėti pristatymo, patvirtinti gavimo, išjungti prekės, atsiimti lėšų; kurjeris – tik savo užsakymą |
| Netinkami duomenys | tuščias pavadinimas, nulinė kaina, per maža / per didelė suma, neegzistuojanti prekė / užsakymas, išjungta prekė, pardavėjas perka pats, netinkamas kurjeris (0, pardavėjas, pirkėjas) |
| Veiksmų tvarka ir pakartojimai | etapų praleidimas, dvigubas patvirtinimas / pristatymas / atšaukimas, veiksmai po galutinės būsenos |
| Atšaukimas ir atmetimas | pirkėjo atšaukimas ir pardavėjo atmetimas su grąžinimu, draudimas atšaukti po patvirtinimo |
| Lėšų apskaita | keli užsakymai: balansas = užrakinta + priskirta; dvigubas išmokėjimas neįmanomas; reentrancy į `withdraw` nepavyksta; jei gavėjas atmeta ETH, lėšos lieka priskirtos |
| Terminai (v0.3) | 7 d. / 3 d. terminai, `updatedAt` ir `deadlineOf`; likus 1 s – atmesta, termino momentu – leidžiama; tik pirkėjas grąžina, tik pardavėjas atsiima; pavėlavęs kurjeris dar gali pristatyti; po grąžinimo / atsiėmimo mokėjimas nepriskiriamas antrą kartą |
| Invariantas (v0.3) | 250 atsitiktinių (fiksuota sėkla) veiksmų iš 6 paskyrų su laiko prasukimu: po kiekvieno žingsnio balansas = užrakinta + priskirta; po kiekvieno atmesto veiksmo visa būsena (užsakymai, priskirtos lėšos, prekės, balansas) nepakito; pasiekiamos visos galutinės būsenos |

Kiekviename neleistino veiksmo teste papildomai tikrinama, kad būsena ir
apskaita nepasikeitė.

### DApp patikra

Visa eiga per sąsają patikrinta automatizuota naršykle (Chrome + Playwright)
prieš vietinį mazgą, piniginę imituojant Hardhat atrakintomis paskyromis.
Patikrinta: prisijungimas ir tinklo rodymas, užsakymas, atmetimas piniginėje
(klaida 4001 → „transakcija atšaukta piniginėje“), atšaukimas, netinkamas
kurjerio adresas (UI) ir kurjeris = pardavėjas (atmeta sutartis),
patvirtinimas, nauja prekė, pašalinio bandymas pažymėti pristatymą ir
atsiimti lėšas (atmeta sutartis), pristatymas, gavimas, abiejų pusių
atsiėmimas (sutarties balansas grįžta į 0), paskyrų keitimas ir mobilus
vaizdas. Ekranvaizdžiai aukščiau – iš šio paleidimo.

Šios patikros metu rastos ir ištaisytos dvi klaidos: po transakcijos likdavo
išjungtas formos mygtukas „Paskelbti“, o rodomi balansai būdavo pasenę dėl
ethers.js užklausų kešo (`cacheTimeout: -1`).

**Rankinė patikra su tikra MetaMask** (atlikti prieš demonstraciją):

- [x] Prisijungimas, paskyra ir tinklas rodomi; kitame tinkle – įspėjimas
- [x] Pilna eiga: pirkėjas užsako → pardavėjas patvirtina → kurjeris pažymi → pirkėjas patvirtina → pardavėjas atsiima
- [x] Atšaukimas ir grąžinimas
- [x] Paskyros pakeitimas MetaMask – atsinaujina vaidmuo ir mygtukai
- [x] Transakcijos atmetimas MetaMask lange – rodoma žinutė, duomenys nepasikeičia
- [x] Neleistinas veiksmas su „Rodyti visus veiksmus“ – sutartis atmeta
- [ ] v0.3: `npm run time` → pirkėjas mato „Susigrąžinti pinigus“ ir atgauna pinigus
- [ ] v0.3: `npm run time` → pardavėjas mato „Atsiimti be patvirtinimo“
- [ ] v0.3: prekė su HTML pavadinimu rodoma kaip tekstas, nieko neįvykdo

v0.3 terminų eiga, XSS ir klaidų pranešimai patikrinti ta pačia
automatizuota naršykle (rezultatai – [docs/ai-review.md](docs/ai-review.md)).

## 11. Transakcijų ir gas sąnaudų analizė

**Kaip atkartoti:** `npm run gas` (atskiras švarus Hardhat tinklas) arba
`npm run gas -- --network localhost` (prieš veikiantį `npm run node`).
Skriptas [scripts/gas-analysis.ts](scripts/gas-analysis.ts) įdiegia naują
sutartį ir prasuka fiksuotą scenarijų; `gasUsed` ir `effectiveGasPrice` imami
iš patvirtintų transakcijų kvitų (`tx.wait()`), ne iš gas limit. Abiem
būdais gauti identiški `gasUsed`.

* Tinklas: Hardhat (EDR), chain ID 31337, hardfork Cancun
* Kodas: lentelėje – v0.2 (`Marketplace.sol` nepakitusi nuo v0.1, commit
  `818b434`), solc 0.8.28, optimizatorius 200 runs; v0.3 palyginimas –
  skyriaus pabaigoje
* Paskyros: #0 pardavėjas, #1 pirkėjas, #2 kurjeris, #3 antras pirkėjas
* Sutarties diegimas: **1 300 736** gas

| # | Veiksmas / funkcija | Ką keičia saugykloje | gasUsed |
|---|---|---|---:|
| 1 | `listProduct("Ausinės", 0.1 ETH)` | `_products` ilgis 0→1, name (1 slot), price, active | 114 025 |
| 2 | `listProduct(63 B pavadinimas, 0.1 ETH)` | `_products` ilgis 1→2, name (ilgis + 2 duomenų slot'ai), price, active | 142 362 |
| 3 | `placeOrder(0)` + 0.1 ETH | `_orders` ilgis 0→1, buyer, amount; productId, state, courier lieka 0 | 103 709 |
| 4 | `confirmOrder(0, courier)` | courier 0→adresas, state 0→1 | 72 853 |
| 5 | `markDelivered(0)` | state 1→2 | 32 936 |
| 6 | `confirmReceipt(0)` | state 2→3, `pendingWithdrawals[seller]` 0→0.1 | 57 905 |
| 7 | `placeOrder(0)` + 0.1 ETH | `_orders` ilgis 1→2, buyer, amount | 86 609 |
| 8 | `confirmReceipt(1)` | state 2→3, `pendingWithdrawals[seller]` 0.1→0.2 | 40 817 |
| 9 | `placeOrder(1)` + 0.1 ETH | `_orders` ilgis 2→3, buyer, amount, productId = 1 | 106 521 |
| 10 | `cancelOrder(2)` | state 0→4, `pendingWithdrawals[buyer]` 0→0.1 | 75 078 |
| 11 | `withdraw()` – pardavėjas | `pendingWithdrawals[seller]` 0.2→0, ETH pervedimas | 29 956 |
| 12 | `withdraw()` – pirkėjas | `pendingWithdrawals[buyer]` 0.1→0, ETH pervedimas | 29 956 |

### Kodėl skiriasi

Kiekviena transakcija moka bazinius 21 000 gas ir calldata kainą (4 gas už
nulinį, 16 už nenulinį baitą). Didžiąją likusios dalies lemia `SSTORE`:
slot'as 0→ne 0 kainuoja ~22 100 gas, ne 0→ne 0 ~5 000, 0→0 ~2 200, o
ne 0→0 grąžina dalį gas (*refund* 4 800).

* **Tas pats veiksmas, skirtinga kaina.** `placeOrder` #3 ir #7 skiriasi
  17 100 = 22 100 − 5 000: pirmą kartą masyvo ilgis keičiamas iš 0, antrą –
  iš 1. #9 brangesnis už #7 per 19 912: `productId = 1` rašomas į tuščią
  slot'ą (0→ne 0), o produktui #0 įrašoma tik nulis (+12 gas – calldata
  nenulinis baitas).
* **`confirmReceipt`** #6 ir #8 skiriasi 17 088: pirmą kartą pardavėjo
  `pendingWithdrawals` keičiamas iš 0, antrą – jau iš 0.1 ETH.
* **`cancelOrder`** (#10) brangesnis už `confirmReceipt` (#6) per 17 173,
  nes būsena keičiama iš `Created = 0` (0→ne 0), o ne 2→3.
* **`confirmOrder`** rašo du tuščius slot'us (courier ir state), todėl
  brangesnis už `markDelivered`, kuris keičia tik vieną jau nenulinį
  slot'ą – pigiausias būseną keičiantis veiksmas.
* **`listProduct`** su 63 baitų pavadinimu: `string` ilgesnis nei 31 baitas
  saugomas atskiruose slot'uose (2 papildomi × ~22 100), nors masyvo ilgio
  keitimas antrą kartą pigesnis.
* **`withdraw`** abiem atvejais vienodas: nulinamas slot'as (*refund*) ir
  ETH pervedamas vidiniu `call` (~9 000 gas už pervedimą su verte).
* **Pastebėjimas optimizavimui (nepamatuota):** `state` (1 baitas)
  `Order` struktūroje užima atskirą slot'ą. Perkėlus jį šalia `buyer` ar
  `courier` adreso, `confirmOrder` ir `cancelOrder` metu nereikėtų rašyti
  naujo tuščio slot'o.

### Mokestis ir pervedama suma (`placeOrder`, #3)

```
gasUsed × effectiveGasPrice = 103 709 × 747 393 015 wei
                            = 77 511 382 192 635 wei ≈ 0.0000775 ETH   (mokestis tinklui)
value                       = 0.1 ETH                                  (prekės kaina → sutartis)
pirkėjas iš viso netenka    = 0.100077511382192635 ETH
```

Mokestis atitenka tinklui (bazinis mokestis sudeginamas, *priority fee* –
bloko kūrėjui), o `value` – sutarčiai ir lieka joje užrakintas. Pas
`withdraw` `value = 0`: ETH išmoka sutartis vidiniu pervedimu, todėl ji
nematoma transakcijos `value` lauke.

`effectiveGasPrice` per scenarijų mažėjo (0.97 → 0.17 gwei), nes Hardhat
taiko EIP-1559: kai blokai mažiau nei pusiau pilni (čia po 1 transakciją),
bazinis mokestis kiekviename bloke mažėja iki 12,5 %. Todėl veiksmus verta
lyginti pagal `gasUsed`, o ne pagal mokestį ETH.

### Skaitymas per `eth_call` (`getOrder(0)`)

```
rezultatas: state=3, buyer=0x7099…79C8, amount=0.1 ETH
blokas prieš/po:          15 / 15
pirkėjo nonce prieš/po:   5 / 5
pirkėjo balansas pasikeitė: false
gas, jei tai būtų transakcija (estimateGas): 34 969
```

`eth_call` mazgas įvykdo lokaliai ant naujausios būsenos kopijos ir grąžina
rezultatą, bet nieko neįrašo: nėra pasirašytos transakcijos, ji nepatenka į
bloką, nekeičia nonce ir būsenos, todėl jai nereikia tinklo sutarimo ir
nemokamas mokestis – skaičiavimo kaštus patiria tik užklausą aptarnaujantis
mazgas. Ta pati funkcija kaip transakcija kainuotų ~35 000 gas (iš jų
21 000 bazinių). Būseną keičianti transakcija (pvz. `markDelivered`,
32 936 gas) turi būti pasirašyta, įtraukta į bloką ir apmokėta, nes jos
rezultatą turi pakartoti ir išsaugoti visi tinklo mazgai. DApp visus
duomenis (prekes, užsakymus, balansus) skaito būtent per `eth_call`.

### v0.3 pokytis (tas pats skriptas, tos pačios sąlygos)

| Veiksmas | v0.2 | v0.3 | Skirtumas |
|---|---:|---:|---:|
| Sutarties diegimas | 1 300 736 | 1 589 849 | +289 113 |
| `placeOrder` (#3) | 103 709 | 101 957 | −1 752 |
| `confirmOrder` | 72 853 | 54 142 | **−18 711** |
| `markDelivered` | 32 936 | 33 310 | +374 |
| `confirmReceipt` (#6) | 57 905 | 56 195 | −1 710 |
| `cancelOrder` | 75 078 | 56 284 | **−18 794** |
| `withdraw` | 29 956 | 30 023 | +67 |
| Pilna eiga (#3–#6) | 267 403 | 245 604 | −21 799 (−8 %) |

`state` v0.3 laikomas tame pačiame slot'e kaip `buyer` (ir naujas
`updatedAt`), todėl būsenos keitimas visada yra „ne 0 → ne 0“ (~5 000), o ne
naujo slot'o užpildymas (~22 100). Diegimas brangesnis dėl naujų funkcijų
(terminai, `deadlineOf`), `markDelivered` – nes papildomai rašomas laikas.
Plačiau – [docs/ai-review.md](docs/ai-review.md).

## Versijos

* **v0.1** – modelio aprašymas, sekų diagrama, sutartis, diegimo scenarijus,
  pirmieji testai (12).
* **v0.2** – DApp su MetaMask, išplėsti testai (31), paleidimo instrukcijos.
* **v0.3** – DI peržiūra ([docs/ai-review.md](docs/ai-review.md)): terminai
  ir grąžinimas, sutankinta `Order` struktūra, XSS ir klaidų pranešimų
  pataisymai, terminų ir invarianto testai (45), palyginimas su v0.2.

## DI naudojimo atskleidimas

Kuriant v0.1 ir v0.2 naudotas Claude Code (modelis Claude Opus 5.5)
projekto struktūrai, sutarties, testų, DApp ir dokumentacijos juodraščiams.
Visas kodas peržiūrėtas, paleistas ir patikrintas testais. v0.3 DI peržiūros
žurnalas, priimti ir atmesti pasiūlymai bei jų patikra –
[docs/ai-review.md](docs/ai-review.md).
