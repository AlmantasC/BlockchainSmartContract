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
| **Pardavėjas** (*seller*) | Sutartį įdiegusi paskyra | Skelbti prekes ir kainas; patvirtinti užsakymą ir paskirti kurjerį; atmesti užsakymą; atsiimti už įvykdytus užsakymus priklausančias lėšas |
| **Pirkėjas** (*buyer*) | Bet kuri paskyra, išskyrus pardavėją | Užsakyti prekę ir sumokėti; atšaukti dar nepatvirtintą užsakymą; patvirtinti prekės gavimą; atsiimti grąžintas lėšas |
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
   └─────────┘                           └───────────┘                └───────────┘                └───────────┘
      │    │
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
| – | Prekės išjungimas / įjungimas | `setProductActive(productId, active)` | pardavėjas | prekė egzistuoja |

Skaitymo funkcijos: `seller()`, `productCount()`, `orderCount()`,
`getProduct(id)`, `getOrder(id)`, `pendingWithdrawals(address)`.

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
    else Sėkminga eiga
        S->>SC: confirmOrder(orderId, courier)
        Note over SC: Confirmed
        SC-->>C: event OrderConfirmed
        C->>SC: markDelivered(orderId)
        Note over SC: Delivered
        B->>SC: confirmReceipt(orderId)
        Note over SC: Completed,<br/>pending[pardavėjas] += price
        S->>SC: withdraw()
        SC-->>S: išmokami ETH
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
  * kurjeris nepažymi pristatymo → užsakymas lieka `Confirmed`, pinigai
    užrakinti; atšaukti nebegalima;
  * pirkėjas nepatvirtina gavimo → užsakymas lieka `Delivered`, pardavėjas
    negauna pinigų.

  Paskutiniai du atvejai yra pagrindinio modelio riba: be terminų ar ginčų
  sprendimo lėšos gali likti užrakintos neribotai. Tai galimas išplėtimas.
* Kurjerio atlygis už pristatymą sutartyje neapskaitomas (laikoma, kad
  pardavėjas su kurjeriu atsiskaito ne grandinėje).
* Prekės aprašas saugomas tik kaip tekstas; atsargų kiekis nesekamas –
  pardavėjas pats išjungia prekę (`setProductActive`) arba atmeta užsakymą.
* Visi duomenys grandinėje vieši – kiekvienas mato užsakymus, sumas ir adresus.
