// Fonctions communes aux deux scripts d'attaque
const { ethers, network } = require("hardhat");

const gwei = (value) => `${ethers.formatUnits(value, "gwei")} gwei`;
const ether = (value) => `${ethers.formatEther(value)} ETH`;

// Sécurité : les scripts refusent de tourner ailleurs que sur Hardhat en local
async function checkLocalNetwork() {
  const { chainId } = await ethers.provider.getNetwork();
  if (chainId !== 31337n) throw new Error("Script réservé au réseau Hardhat local");
}

// Plus aucun bloc n'est miné automatiquement : les transactions restent en attente
async function stopMining() {
  await network.provider.send("evm_setAutomine", [false]);
  await network.provider.send("evm_setIntervalMining", [0]);
}

async function restoreMining() {
  await network.provider.send("evm_setAutomine", [true]);
}

async function mineBlock() {
  await network.provider.send("evm_mine");
}

// Lit les transactions en attente, comme peut le faire n'importe quel noeud
async function readMempool() {
  return network.provider.send("eth_pendingTransactions");
}

// Priorité de frais d'une transaction lue dans le mempool
function getPriority(tx) {
  return BigInt(tx.maxPriorityFeePerGas ?? tx.gasPrice);
}

// Frais maximum d'une transaction lue dans le mempool
function getMaxFee(tx) {
  return BigInt(tx.maxFeePerGas ?? tx.gasPrice);
}

// names : { adresse en minuscules: nom }, utilisé seulement pour l'affichage
async function printMempool(contract, names) {
  console.log("\n--- Transactions en attente (ordre d'arrivée) ---");
  for (const tx of await readMempool()) {
    const call = contract.interface.parseTransaction({ data: tx.input, value: tx.value });
    console.log(
      `${names[tx.from.toLowerCase()]} | ${call.name}(${call.args.join(", ")})` +
        ` | valeur ${ether(BigInt(tx.value))} | priorité ${gwei(getPriority(tx))}` +
        ` | nonce ${Number(tx.nonce)}`
    );
  }
}

// Retrouve le message du require qui a annulé une transaction minée
async function getRevertReason(contract, hash) {
  const trace = await network.provider.send("debug_traceTransaction", [
    hash,
    { disableStorage: true, disableMemory: true, disableStack: true },
  ]);
  const data = "0x" + trace.returnValue.replace(/^0x/, "");
  return contract.interface.parseError(data)?.args[0] ?? "raison inconnue";
}

async function printBlock(contract, names) {
  const block = await ethers.provider.getBlock("latest", true);
  console.log(`\n--- Ordre final dans le bloc ${block.number} ---`);
  for (const [index, tx] of block.prefetchedTransactions.entries()) {
    const receipt = await ethers.provider.getTransactionReceipt(tx.hash);
    const call = contract.interface.parseTransaction(tx);
    const result =
      receipt.status === 1
        ? "SUCCÈS"
        : `ÉCHEC (revert : ${await getRevertReason(contract, tx.hash)})`;
    console.log(
      `${index + 1}. ${names[tx.from.toLowerCase()]} | ${call.name}` +
        ` | priorité ${gwei(tx.maxPriorityFeePerGas)}` +
        ` | ${result}`
    );
  }
}

// Coût en gas réellement payé pour une transaction minée
async function getGasCost(hash) {
  const receipt = await ethers.provider.getTransactionReceipt(hash);
  return receipt.gasUsed * receipt.gasPrice;
}

// Cherche dans le mempool un appel à functionName fait par quelqu'un d'autre que le bot
async function findPendingCall(bot, contract, functionName) {
  const target = (await contract.getAddress()).toLowerCase();
  for (const tx of await readMempool()) {
    if (tx.to?.toLowerCase() !== target) continue;
    if (tx.from.toLowerCase() === bot.address.toLowerCase()) continue;
    const call = contract.interface.parseTransaction({ data: tx.input, value: tx.value });
    if (call?.name === functionName) return { tx, call };
  }
  throw new Error(`Aucun appel à ${functionName} dans le mempool`);
}

// Options de gas pour passer avant la transaction tx
function feesToOutbid(tx) {
  const extra = ethers.parseUnits("5", "gwei");
  return {
    maxPriorityFeePerGas: getPriority(tx) + extra,
    maxFeePerGas: getMaxFee(tx) + extra,
    gasLimit: 200000n,
  };
}

module.exports = {
  findPendingCall,
  feesToOutbid,
  gwei,
  ether,
  checkLocalNetwork,
  stopMining,
  restoreMining,
  mineBlock,
  readMempool,
  getPriority,
  getMaxFee,
  printMempool,
  printBlock,
  getRevertReason,
  getGasCost,
};
