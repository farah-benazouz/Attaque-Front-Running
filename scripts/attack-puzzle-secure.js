// Même attaque contre PuzzleSecure : elle doit échouer (local uniquement)
// Lancer : npx hardhat run scripts/attack-puzzle-secure.js
const { ethers } = require("hardhat");
const m = require("./utils/mempool");

const VICTIM_FEES = {
  maxPriorityFeePerGas: ethers.parseUnits("2", "gwei"),
  maxFeePerGas: ethers.parseUnits("100", "gwei"),
  gasLimit: 200000n,
};

// Hash correct, calculé hors chaîne : il contient l'adresse de l'auteur
function makeCommitment(address, solution, salt) {
  return ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["address", "string", "bytes32"],
      [address, solution, salt]
    )
  );
}

async function copyCommit(bot, puzzle) {
  const { tx, call } = await m.findPendingCall(bot, puzzle, "commit");
  console.log("\n[BOT] Commit détecté : je copie le même hash");
  await puzzle.connect(bot).commit(call.args[0], m.feesToOutbid(tx));
}

// Le bot tente deux attaques, toutes placées avant le reveal de la victime
async function attackReveal(bot, puzzle) {
  const { tx, call } = await m.findPendingCall(bot, puzzle, "reveal");
  const [solution, salt] = call.args;
  const fees = m.feesToOutbid(tx);
  const nonce = await ethers.provider.getTransactionCount(bot.address, "pending");
  console.log(`\n[BOT] Reveal détecté, solution lue : "${solution}"`);

  console.log("[BOT] Essai 1 : copier le reveal, avec le commit copié");
  await puzzle.connect(bot).reveal(solution, salt, { ...fees, nonce });

  console.log("[BOT] Essai 2 : faire un commit à mon nom, puis un reveal dans le même bloc");
  const ownCommitment = makeCommitment(bot.address, solution, salt);
  await puzzle.connect(bot).commit(ownCommitment, { ...fees, nonce: nonce + 1 });
  await puzzle.connect(bot).reveal(solution, salt, { ...fees, nonce: nonce + 2 });
}

async function main() {
  await m.checkLocalNetwork();
  const [, victim, bot] = await ethers.getSigners();
  const names = {
    [victim.address.toLowerCase()]: "VICTIME",
    [bot.address.toLowerCase()]: "BOT",
  };
  const solution = "le-mempool-est-public-7f3a9c";
  const reward = ethers.parseEther("5");
  const puzzle = await ethers.deployContract("PuzzleSecure", [ethers.id(solution)], {
    value: reward,
  });
  console.log("=== ATTAQUE CONTRE PUZZLE SECURE ===");

  const victimBefore = await ethers.provider.getBalance(victim);
  const botBefore = await ethers.provider.getBalance(bot);

  await m.stopMining();
  try {
    // Étape 1 : commit
    const salt = ethers.hexlify(ethers.randomBytes(32));
    const commitment = makeCommitment(victim.address, solution, salt);
    await puzzle.connect(victim).commit(commitment, VICTIM_FEES);
    await copyCommit(bot, puzzle);
    await m.printMempool(puzzle, names);
    await m.mineBlock();
    await m.printBlock(puzzle, names);

    // Étape 2 : reveal
    await puzzle.connect(victim).reveal(solution, salt, VICTIM_FEES);
    await attackReveal(bot, puzzle);
    await m.printMempool(puzzle, names);
    await m.mineBlock();
    await m.printBlock(puzzle, names);

    const victimAfter = await ethers.provider.getBalance(victim);
    const botAfter = await ethers.provider.getBalance(bot);
    console.log("\n--- Résultat ---");
    console.log(`Gagnant enregistré          : ${names[(await puzzle.winner()).toLowerCase()]}`);
    console.log(`Victime, bilan gas compris  : ${m.ether(victimAfter - victimBefore)}`);
    console.log(`Bot, bilan gas compris      : ${m.ether(botAfter - botBefore)}`);
    if ((await puzzle.winner()) !== victim.address) throw new Error("La protection a échoué");
  } finally {
    await m.restoreMining();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
