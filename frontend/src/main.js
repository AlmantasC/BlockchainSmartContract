import { BrowserProvider, Contract, ZeroAddress, formatEther, getAddress, isAddress, parseEther } from "ethers";

const CHAIN_ID = 31337n;
const CHAIN = {
  chainId: "0x7a69",
  chainName: "Hardhat Local",
  rpcUrls: ["http://127.0.0.1:8545"],
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
};
const STATES = ["Sukurtas", "Patvirtintas", "Pristatytas", "Užbaigtas", "Atšauktas", "Atmestas", "Grąžintas"];
const S = { Created: 0, Confirmed: 1, Delivered: 2 };

const $ = (id) => document.getElementById(id);

let provider, signer, account, contract, info, seller;
let products = [];
let orders = [];
let deadlines = [];
let now = 0n;
let busy = false;
let refreshPromise = null;
let refreshAgain = false;
let dataErrorShown = false;

const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "–");
const eth = (wei) => `${formatEther(wei)} ETH`;
const same = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();
const fmtDate = (ts) => new Date(Number(ts) * 1000).toLocaleString("lt-LT", { dateStyle: "short", timeStyle: "short" });

function fmtLeft(sec) {
  const d = sec / 86400n;
  const h = (sec % 86400n) / 3600n;
  const m = (sec % 3600n) / 60n;
  return d > 0n ? `liko ${d} d. ${h} val.` : h > 0n ? `liko ${h} val. ${m} min.` : `liko ${m} min.`;
}

function showError(msg) {
  $("appError").textContent = msg;
  $("appError").classList.remove("hidden");
}

function clearError() {
  $("appError").classList.add("hidden");
}

function setConnectedUi(connected) {
  $("app").classList.toggle("hidden", !connected);
  $("intro").classList.toggle("hidden", connected);
}

async function loadContractInfo() {
  const res = await fetch("/contract.json", { cache: "no-store" });
  if (!res.ok) throw new Error("Nerastas contract.json – paleiskite „npm run deploy:local“ ir perkraukite puslapį.");
  return res.json();
}

async function init() {
  if (!window.ethereum) {
    showError("MetaMask nerastas. Įdiekite MetaMask naršyklės plėtinį.");
    $("connectBtn").disabled = true;
    return;
  }

  try {
    info = await loadContractInfo();
  } catch (e) {
    showError(e.message);
  }

  provider = new BrowserProvider(window.ethereum, "any", { cacheTimeout: -1 });
  window.ethereum.on("accountsChanged", onAccountsChanged);
  window.ethereum.on("chainChanged", () => window.location.reload());

  $("connectBtn").addEventListener("click", connect);
  $("switchNetworkBtn").addEventListener("click", switchNetwork);

  const accounts = await window.ethereum.request({ method: "eth_accounts" });
  if (accounts.length) await onAccountsChanged(accounts);
}

async function connect() {
  try {
    const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    await onAccountsChanged(accounts);
  } catch (e) {
    showError(e.code === 4001 ? "Prisijungimas atšauktas MetaMask piniginėje." : e.message);
  }
}

async function switchNetwork() {
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN.chainId }] });
  } catch (e) {
    if (e.code === 4902) {
      await window.ethereum.request({ method: "wallet_addEthereumChain", params: [CHAIN] });
    } else {
      showError(e.code === 4001 ? "Tinklo perjungimas atšauktas." : e.message);
    }
  }
}

async function onAccountsChanged(accounts) {
  if (!accounts.length) {
    account = signer = contract = undefined;
    $("accountBadge").textContent = "Neprisijungta";
    $("accountBadge").className = "badge muted";
    $("roleBadge").classList.add("hidden");
    $("connectBtn").classList.remove("hidden");
    setConnectedUi(false);
    return;
  }

  account = getAddress(accounts[0]);
  $("accountBadge").textContent = short(account);
  $("accountBadge").title = account;
  $("accountBadge").className = "badge";
  $("connectBtn").classList.add("hidden");

  if (!(await checkNetwork())) return;
  signer = await provider.getSigner(account);
  await setupContract();
}

async function checkNetwork() {
  const { chainId } = await provider.getNetwork();
  const ok = chainId === CHAIN_ID;
  $("networkBadge").textContent = ok ? `Hardhat Local (${chainId})` : `Chain ID ${chainId}`;
  $("networkBadge").className = `badge ${ok ? "good" : "bad"}`;
  $("networkWarning").classList.toggle("hidden", ok);
  if (!ok) setConnectedUi(false);
  return ok;
}

async function setupContract() {
  if (!info) return;
  if (BigInt(info.chainId) !== CHAIN_ID) {
    showError(`contract.json skirtas tinklui ${info.chainId}, o DApp naudoja ${CHAIN_ID}. Įvykdykite „npm run deploy:local“.`);
    setConnectedUi(false);
    return;
  }
  const code = await provider.getCode(info.address);
  if (code === "0x") {
    showError(
      `Adresu ${info.address} sutarties nėra. Jei mazgas buvo paleistas iš naujo, ` +
        "įvykdykite „npm run deploy:local“ ir perkraukite puslapį.",
    );
    setConnectedUi(false);
    return;
  }

  clearError();
  contract = new Contract(info.address, info.abi, signer);
  seller = await contract.seller();
  $("contractAddress").textContent = info.address;
  $("sellerAddress").textContent = seller;
  setConnectedUi(true);
  await refresh();

  provider.off("block");
  provider.on("block", () => refresh());
}

function refresh() {
  if (!contract) return Promise.resolve();
  if (refreshPromise) {
    refreshAgain = true;
    return refreshPromise;
  }
  refreshPromise = (async () => {
    do {
      refreshAgain = false;
      await loadData();
    } while (refreshAgain);
    refreshPromise = null;
  })();
  return refreshPromise;
}

async function loadData() {
  try {
    const [productCount, orderCount, pending, balance] = await Promise.all([
      contract.productCount(),
      contract.orderCount(),
      contract.pendingWithdrawals(account),
      provider.getBalance(info.address),
    ]);
    products = await Promise.all([...Array(Number(productCount)).keys()].map((i) => contract.getProduct(i)));
    orders = await Promise.all([...Array(Number(orderCount)).keys()].map((i) => contract.getOrder(i)));
    deadlines = await Promise.all(orders.map((_, i) => contract.deadlineOf(i)));
    now = BigInt((await provider.getBlock("latest")).timestamp);

    $("contractBalance").textContent = eth(balance);
    $("myPending").textContent = eth(pending);
    $("withdrawBtn").disabled = busy || (pending === 0n && !showAll());
    render();
    if (dataErrorShown) {
      clearError();
      dataErrorShown = false;
    }
  } catch (e) {
    showError(`Nepavyko nuskaityti duomenų – ar veikia vietinis mazgas („npm run node“)? (${e.shortMessage ?? e.message})`);
    dataErrorShown = true;
  }
}

const isSeller = () => same(account, seller);
const showAll = () => $("showAllActions").checked;

function roleName() {
  if (isSeller()) return "Pardavėjas";
  if (orders.some((o) => same(o.courier, account))) return "Kurjeris";
  return "Pirkėjas";
}

function render() {
  $("roleBadge").textContent = roleName();
  $("roleBadge").classList.remove("hidden");
  document.querySelectorAll(".seller-only").forEach((el) => el.classList.toggle("hidden", !isSeller() && !showAll()));
  renderProducts();
  renderOrders();
  $("productForm").querySelector("button").disabled = busy;
  if (busy) document.querySelectorAll("main button").forEach((b) => (b.disabled = true));
}

function renderProducts() {
  $("products").innerHTML = products
    .map((p, id) => {
      const buy =
        !isSeller() || showAll()
          ? `<button class="btn primary small" data-action="order" data-id="${id}" ${p.active || showAll() ? "" : "disabled"}>Užsakyti</button>`
          : "";
      const toggle =
        isSeller() || showAll()
          ? `<button class="btn small" data-action="toggle" data-id="${id}">${p.active ? "Išjungti" : "Įjungti"}</button>`
          : "";
      return `
        <div class="product ${p.active ? "" : "inactive"}">
          <div><small class="muted-text">#${id}</small> <b>${escapeHtml(p.name)}</b></div>
          <div class="price">${eth(p.price)}</div>
          ${p.active ? "" : `<small class="muted-text">Neparduodama</small>`}
          <div class="actions">${buy}${toggle}</div>
        </div>`;
    })
    .join("");
}

function renderOrders() {
  $("noOrders").classList.toggle("hidden", orders.length > 0);
  $("orders").innerHTML = orders
    .map((o, id) => {
      const state = Number(o.state);
      const product = products[Number(o.productId)];
      return `
        <tr>
          <td>${id}</td>
          <td>${product ? escapeHtml(product.name) : `#${o.productId}`}</td>
          <td>${eth(o.amount)}</td>
          <td title="${o.buyer}">${short(o.buyer)}${same(o.buyer, account) ? '<span class="you">(jūs)</span>' : ""}</td>
          <td title="${o.courier}">${o.courier === ZeroAddress ? "–" : short(o.courier)}${same(o.courier, account) ? '<span class="you">(jūs)</span>' : ""}</td>
          <td><span class="state state-${state}">${STATES[state]}</span></td>
          <td>${deadlineCell(deadlines[id])}</td>
          <td><div class="row-actions">${orderActions(o, id, state)}</div></td>
        </tr>`;
    })
    .join("");
}

const expired = (id) => deadlines[id] > 0n && now >= deadlines[id];

function deadlineCell(d) {
  if (!d) return '<span class="muted-text">–</span>';
  const left = now >= d ? '<span class="overdue">baigėsi</span>' : `<small class="muted-text">${fmtLeft(d - now)}</small>`;
  return `${fmtDate(d)}<br />${left}`;
}

function orderActions(o, id, state) {
  const all = showAll();
  const buyer = same(o.buyer, account);
  const courier = same(o.courier, account);
  const out = [];

  if (all || (state === S.Created && isSeller())) {
    out.push(
      `<input data-courier="${id}" placeholder="Kurjerio adresas 0x…" />`,
      `<button class="btn primary small" data-action="confirm" data-id="${id}">Patvirtinti</button>`,
      `<button class="btn danger small" data-action="reject" data-id="${id}">Atmesti</button>`,
    );
  }
  if (all || (state === S.Created && buyer)) {
    out.push(`<button class="btn danger small" data-action="cancel" data-id="${id}">Atšaukti</button>`);
  }
  if (all || (state === S.Confirmed && courier)) {
    out.push(`<button class="btn primary small" data-action="deliver" data-id="${id}">Pažymėti pristatytą</button>`);
  }
  if (all || (state === S.Delivered && buyer)) {
    out.push(`<button class="btn primary small" data-action="receive" data-id="${id}">Patvirtinti gavimą</button>`);
  }
  if (all || (state === S.Confirmed && buyer && expired(id))) {
    out.push(`<button class="btn danger small" data-action="refund" data-id="${id}">Susigrąžinti pinigus</button>`);
  }
  if (all || (state === S.Delivered && isSeller() && expired(id))) {
    out.push(`<button class="btn primary small" data-action="claim" data-id="${id}">Atsiimti be patvirtinimo</button>`);
  }
  return out.join("") || '<span class="muted-text">–</span>';
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

const ERRORS = {
  NotSeller: () => "šį veiksmą gali atlikti tik pardavėjas.",
  NotBuyer: () => "šį veiksmą gali atlikti tik šio užsakymo pirkėjas.",
  NotCourier: () => "pristatymą gali pažymėti tik paskirtas kurjeris.",
  SellerCannotBuy: () => "pardavėjas negali pirkti savo prekės.",
  ProductNotFound: () => "tokios prekės nėra.",
  ProductInactive: () => "prekė šiuo metu neparduodama.",
  OrderNotFound: () => "tokio užsakymo nėra.",
  InvalidState: ([cur, exp]) =>
    `veiksmas negalimas, kai užsakymas „${STATES[Number(cur)]}“ (reikia „${STATES[Number(exp)]}“).`,
  WrongPayment: ([sent, exp]) => `netinkama suma ${eth(sent)}, reikia ${eth(exp)}.`,
  InvalidCourier: () => "netinkamas kurjeris: negali būti tuščias adresas, pardavėjas ar pirkėjas.",
  EmptyName: () => "pavadinimas negali būti tuščias.",
  ZeroPrice: () => "kaina turi būti didesnė už 0.",
  NothingToWithdraw: () => "neturite priskirtų lėšų.",
  TransferFailed: () => "nepavyko pervesti lėšų.",
  DeadlineNotReached: ([d]) => `terminas dar nesibaigė (baigsis ${fmtDate(d)}).`,
};

function findRevertData(e) {
  for (const d of [e?.data, e?.info?.error?.data, e?.info?.error?.data?.data, e?.error?.data]) {
    if (typeof d === "string" && d.startsWith("0x")) return d;
  }
}

function explainError(e) {
  if (e?.code === "ACTION_REJECTED" || e?.info?.error?.code === 4001) return "transakcija atšaukta piniginėje.";
  let rev = e?.revert;
  if (!rev) {
    const data = findRevertData(e);
    try {
      rev = data && contract.interface.parseError(data);
    } catch {}
  }
  if (rev?.name) return `sutartis atmetė veiksmą – ${ERRORS[rev.name]?.(rev.args) ?? rev.name}`;
  if (e?.code === "INSUFFICIENT_FUNDS") return "nepakanka ETH.";
  const raw = [e?.shortMessage, e?.message, e?.info?.error?.message, e?.info?.error?.data?.message].join(" ");
  if (/nonce/i.test(raw)) {
    return "MetaMask naudoja pasenusį nonce (mazgas paleistas iš naujo?). MetaMask → Settings → Advanced → Clear activity tab data ir bandykite dar kartą.";
  }
  return e?.shortMessage ?? e?.message ?? String(e);
}

function setTx(kind, html) {
  const el = $("txStatus");
  el.className = `tx ${kind}`;
  el.innerHTML = html;
}

async function runTx(rawLabel, send) {
  if (busy) return;
  const label = escapeHtml(rawLabel);
  busy = true;
  render();
  setTx("pending", `<span><b>${label}</b>: patvirtinkite transakciją MetaMask piniginėje…</span>`);
  let result;
  try {
    const tx = await send();
    setTx("pending", `<span><b>${label}</b>: išsiųsta <code>${short(tx.hash)}</code>, laukiama įtraukimo į bloką…</span>`);
    const receipt = await tx.wait();
    result = ["success", `patvirtinta bloke #${receipt.blockNumber}.`];
  } catch (e) {
    result = ["error", escapeHtml(explainError(e))];
  }
  busy = false;
  await refresh();
  setTx(result[0], `<span><b>${label}</b>: ${result[1]}</span>`);
}

function onAction(action, id) {
  switch (action) {
    case "order": {
      const p = products[id];
      return runTx(`Užsakymas „${p.name}“`, () => contract.placeOrder(id, { value: p.price }));
    }
    case "toggle": {
      const p = products[id];
      return runTx(p.active ? "Prekės išjungimas" : "Prekės įjungimas", () => contract.setProductActive(id, !p.active));
    }
    case "confirm": {
      const courier = document.querySelector(`[data-courier="${id}"]`).value.trim();
      if (!isAddress(courier)) {
        setTx("error", "<span>Įveskite teisingą kurjerio adresą (0x…, 40 šešioliktainių simbolių).</span>");
        return;
      }
      return runTx(`Užsakymo #${id} patvirtinimas`, () => contract.confirmOrder(id, courier));
    }
    case "reject":
      return runTx(`Užsakymo #${id} atmetimas`, () => contract.rejectOrder(id));
    case "cancel":
      return runTx(`Užsakymo #${id} atšaukimas`, () => contract.cancelOrder(id));
    case "deliver":
      return runTx(`Užsakymo #${id} pristatymas`, () => contract.markDelivered(id));
    case "receive":
      return runTx(`Užsakymo #${id} gavimo patvirtinimas`, () => contract.confirmReceipt(id));
    case "refund":
      return runTx(`Užsakymo #${id} pinigų grąžinimas`, () => contract.refundUndelivered(id));
    case "claim":
      return runTx(`Užsakymo #${id} mokėjimo atsiėmimas`, () => contract.claimPayment(id));
  }
}

$("app").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-action]");
  if (btn) onAction(btn.dataset.action, Number(btn.dataset.id));
});

$("withdrawBtn").addEventListener("click", () => runTx("Lėšų atsiėmimas", () => contract.withdraw()));

$("productForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("productName").value.trim();
  if (!name) {
    setTx("error", "<span>Įveskite prekės pavadinimą.</span>");
    return;
  }
  let price;
  try {
    price = parseEther($("productPrice").value.trim().replace(",", "."));
  } catch {
    setTx("error", "<span>Netinkama kaina. Pavyzdys: 0.15</span>");
    return;
  }
  if (price <= 0n) {
    setTx("error", "<span>Kaina turi būti didesnė už 0.</span>");
    return;
  }
  runTx(`Prekės „${name}“ paskelbimas`, async () => {
    const tx = await contract.listProduct(name, price);
    $("productForm").reset();
    return tx;
  });
});

$("showAllActions").addEventListener("change", () => refresh());

init();
