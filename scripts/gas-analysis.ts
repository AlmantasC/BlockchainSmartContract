// Transakcijų ir gas sąnaudų analizė.
// npm run gas                       – atskirame, švariame Hardhat tinkle (atkuriami rezultatai)
// npm run gas -- --network localhost – prieš paleistą `npm run node`
import { network } from "hardhat";
import type { ContractTransactionResponse, TransactionReceipt } from "ethers";

const { ethers, networkName } = await network.getOrCreate();
const [seller, buyer, courier, buyer2] = await ethers.getSigners();
const { chainId } = await ethers.provider.getNetwork();

type Row = { step: string; fn: string; changes: string; r: TransactionReceipt; value: bigint };
const rows: Row[] = [];

async function track(step: string, fn: string, changes: string, txp: Promise<ContractTransactionResponse>) {
  const tx = await txp;
  const r = (await tx.wait())!;
  rows.push({ step, fn, changes, r, value: tx.value });
  return r;
}

const gwei = (x: bigint) => ethers.formatUnits(x, "gwei");
const PRICE = ethers.parseEther("0.1");

const m = await ethers.deployContract("Marketplace", [], seller);
const deployReceipt = (await m.deploymentTransaction()!.wait())!;
const addr = await m.getAddress();

await track("1", "listProduct(\"Ausinės\", 0.1 ETH)", "_products ilgis 0→1, name (1 slot), price, active", m.listProduct("Ausinės", PRICE));
await track("2", "listProduct(ilgas pavadinimas, 0.1 ETH)", "_products ilgis 1→2, name > 31 baito (ilgis + 2 duomenų slot'ai), price, active",
  m.listProduct("Belaidės triukšmą slopinančios ausinės su įkrovimo dėklu", PRICE));
await track("3", "placeOrder(0) + 0.1 ETH", "_orders ilgis 0→1, buyer, amount (productId=0, state=0, courier=0 – nuliai), ETH į sutartį", m.connect(buyer).placeOrder(0, { value: PRICE }));
await track("4", "confirmOrder(0, courier)", "courier 0→adresas, state 0→1", m.confirmOrder(0, courier.address));
await track("5", "markDelivered(0)", "state 1→2", m.connect(courier).markDelivered(0));
await track("6", "confirmReceipt(0)", "state 2→3, pendingWithdrawals[seller] 0→0.1", m.connect(buyer).confirmReceipt(0));
await track("7", "placeOrder(0) + 0.1 ETH", "_orders ilgis 1→2, buyer, amount (productId=0)", m.connect(buyer2).placeOrder(0, { value: PRICE }));
await m.confirmOrder(1, courier.address);
await m.connect(courier).markDelivered(1);
await track("8", "confirmReceipt(1)", "state 2→3, pendingWithdrawals[seller] 0.1→0.2", m.connect(buyer2).confirmReceipt(1));
await track("9", "placeOrder(1) + 0.1 ETH", "_orders ilgis 2→3, buyer, amount, productId=1 (ne nulis)", m.connect(buyer).placeOrder(1, { value: PRICE }));
await track("10", "cancelOrder(2)", "state 0→4, pendingWithdrawals[buyer] 0→0.1", m.connect(buyer).cancelOrder(2));
await track("11", "withdraw() – pardavėjas", "pendingWithdrawals[seller] 0.2→0, ETH pervedimas", m.connect(seller).withdraw());
await track("12", "withdraw() – pirkėjas", "pendingWithdrawals[buyer] 0.1→0, ETH pervedimas", m.connect(buyer).withdraw());

console.log(`Tinklas: ${networkName}, chain ID ${chainId}`);
console.log(`Sutartis: ${addr}, diegimo gasUsed: ${deployReceipt.gasUsed}\n`);
console.log("| # | Veiksmas / funkcija | Ką keičia | gasUsed | effectiveGasPrice, gwei | Mokestis, ETH | Pervesta (value), ETH |");
console.log("|---|---|---|---:|---:|---:|---:|");
for (const { step, fn, changes, r, value } of rows) {
  const fee = r.gasUsed * r.gasPrice;
  console.log(`| ${step} | \`${fn}\` | ${changes} | ${r.gasUsed} | ${gwei(r.gasPrice)} | ${ethers.formatEther(fee)} | ${ethers.formatEther(value)} |`);
}

const p = rows[2];
const fee = p.r.gasUsed * p.r.gasPrice;
console.log(`\nMokesčio pavyzdys (${p.fn}), tx ${p.r.hash}:`);
console.log(`  gasUsed × effectiveGasPrice = ${p.r.gasUsed} × ${p.r.gasPrice} wei = ${fee} wei = ${ethers.formatEther(fee)} ETH`);
console.log(`  value (prekės kaina, eina į sutartį) = ${ethers.formatEther(p.value)} ETH`);
console.log(`  pirkėjas iš viso netenka = ${ethers.formatEther(p.value + fee)} ETH`);

const data = m.interface.encodeFunctionData("getOrder", [0]);
const blockBefore = await ethers.provider.getBlockNumber();
const nonceBefore = await ethers.provider.getTransactionCount(buyer.address);
const balBefore = await ethers.provider.getBalance(buyer.address);
const raw = await ethers.provider.call({ from: buyer.address, to: addr, data });
const gasIfExecuted = await ethers.provider.estimateGas({ from: buyer.address, to: addr, data });
const [order] = m.interface.decodeFunctionResult("getOrder", raw);

console.log(`\neth_call getOrder(0):`);
console.log(`  rezultatas: state=${order.state}, buyer=${order.buyer}, amount=${ethers.formatEther(order.amount)} ETH`);
console.log(`  blokas prieš/po: ${blockBefore} / ${await ethers.provider.getBlockNumber()}`);
console.log(`  pirkėjo nonce prieš/po: ${nonceBefore} / ${await ethers.provider.getTransactionCount(buyer.address)}`);
console.log(`  pirkėjo balansas pasikeitė: ${(await ethers.provider.getBalance(buyer.address)) !== balBefore}`);
console.log(`  gas, jei tai būtų transakcija (estimateGas): ${gasIfExecuted}`);
