// Déploie chaque contrat en local et enregistre son bytecode pour Mythril
// Lancer : npx hardhat run audit/mythril/bytecode.js
const fs = require("fs");
const path = require("path");
const { ethers } = require("hardhat");

async function save(name, args, options = {}) {
  const contract = await ethers.deployContract(name, args, options);
  const code = await ethers.provider.getCode(contract);
  fs.writeFileSync(path.join(__dirname, `${name}.bin`), code.slice(2));
  console.log(`${name} : ${code.length / 2 - 1} octets`);
}

async function main() {
  const solutionHash = ethers.id("le-mempool-est-public-7f3a9c");
  const reward = { value: ethers.parseEther("5") };
  const token = await ethers.deployContract("MockToken");
  const tokenAddress = await token.getAddress();

  await save("PuzzleVulnerable", [solutionHash], reward);
  await save("PuzzleWeakCommit", [solutionHash], reward);
  await save("PuzzleSecure", [solutionHash], reward);
  await save("MiniDEXVulnerable", [tokenAddress]);
  await save("MiniDEXSecure", [tokenAddress]);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
