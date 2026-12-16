import { BrowserProvider, Contract, ZeroAddress, formatEther, getAddress } from "ethers";

const CHAIN_ID = 31337n;
const CHAIN = {
  chainId: "0x7a69",
  chainName: "Hardhat Local",
  rpcUrls: ["http://127.0.0.1:8545"],
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
};
const STATES = ["Sukurtas", "Patvirtintas", "Pristatytas", "Užbaigtas", "Atšauktas", "Atmestas"];
const S = { Created: 0, Confirmed: 1, Delivered: 2 };

const $ = (id) => document.getElementById(id);

let provider, signer, account, contract, info, seller;
let products = [];
let orders = [];
let busy = false;
let refreshing = false;

const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "–");
const eth = (wei) => `${formatEther(wei)} ETH`;
const same = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();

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

  provider = new BrowserProvider(window.ethereum, "any");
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

async function refresh() {
  if (!contract || refreshing) return;
  refreshing = true;
  try {
    const [productCount, orderCount, pending, balance] = await Promise.all([
      contract.productCount(),
      contract.orderCount(),
      contract.pendingWithdrawals(account),
      provider.getBalance(info.address),
    ]);
    products = await Promise.all([...Array(Number(productCount)).keys()].map((i) => contract.getProduct(i)));
    orders = await Promise.all([...Array(Number(orderCount)).keys()].map((i) => contract.getOrder(i)));

    $("contractBalance").textContent = eth(balance);
    $("myPending").textContent = eth(pending);
    $("withdrawBtn").disabled = busy || (pending === 0n && !showAll());
    render();
  } catch (e) {
    showError(`Nepavyko nuskaityti duomenų: ${e.shortMessage ?? e.message}`);
  } finally {
    refreshing = false;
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
  document.querySelectorAll("main button").forEach((b) => {
    if (busy) b.disabled = true;
  });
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
          <td><div class="row-actions">${orderActions(o, id, state)}</div></td>
        </tr>`;
    })
    .join("");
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
  return out.join("") || '<span class="muted-text">–</span>';
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

$("showAllActions").addEventListener("change", () => refresh());

init();
