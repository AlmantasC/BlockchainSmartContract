// Sutarties diegimas ir pradiniai duomenys.
// Paleidimas: npx hardhat run scripts/deploy.ts --network localhost
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { network } from "hardhat";

const { ethers, networkName } = await network.getOrCreate();

// Vaidmenys pagal standartines Hardhat paskyras (npx hardhat node):
// #0 – pardavėjas (diegia sutartį), #1 – pirkėjas, #2 – kurjeris, #3 – pašalinis
const [seller, buyer, courier, outsider] = await ethers.getSigners();

const marketplace = await ethers.deployContract("Marketplace", [], seller);
await marketplace.waitForDeployment();
const address = await marketplace.getAddress();

// Pradinės prekės (kainos sveikaisiais wei)
const products: [string, bigint][] = [
  ["Belaidės ausinės", ethers.parseEther("0.1")],
  ["Mechaninė klaviatūra", ethers.parseEther("0.25")],
];
for (const [name, price] of products) {
  await (await marketplace.listProduct(name, price)).wait();
}

const { chainId } = await ethers.provider.getNetwork();

// Adresas ir ABI išsaugomi, kad juos galėtų naudoti DApp
const artifact = JSON.parse(
  await readFile("artifacts/contracts/Marketplace.sol/Marketplace.json", "utf8"),
);
const info = JSON.stringify({ network: networkName, chainId: Number(chainId), address, abi: artifact.abi }, null, 2);
await mkdir("deployments", { recursive: true });
await writeFile(`deployments/${networkName}.json`, info);
await mkdir("frontend/public", { recursive: true });
await writeFile("frontend/public/contract.json", info);

console.log(`Tinklas:     ${networkName} (chain ID ${chainId})`);
console.log(`Marketplace: ${address}`);
console.log(`Pardavėjas:  ${seller.address}`);
console.log(`Pirkėjas:    ${buyer.address}`);
console.log(`Kurjeris:    ${courier.address}`);
console.log(`Pašalinis:   ${outsider.address}`);
console.log(`Prekių:      ${await marketplace.productCount()}`);
console.log(`Išsaugota:   deployments/${networkName}.json, frontend/public/contract.json`);
