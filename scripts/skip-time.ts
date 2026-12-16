// Prasuka vietinio mazgo laiką terminų demonstracijai.
// npm run time            – 8 dienos (užtenka abiem terminams)
// DAYS=2 npm run time     – kitas dienų skaičius (Git Bash / Linux / macOS)
import { network } from "hardhat";

const { ethers } = await network.getOrCreate();
const days = Number(process.env.DAYS ?? 8);

await ethers.provider.send("evm_increaseTime", [Math.round(days * 86400)]);
await ethers.provider.send("evm_mine", []);
const block = await ethers.provider.getBlock("latest");
console.log(`Laikas prasuktas ${days} d. Bloko laikas: ${new Date(block!.timestamp * 1000).toLocaleString("lt-LT")}`);
