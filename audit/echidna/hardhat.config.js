// Compile les contrats de test d'Echidna à part, sans les ajouter au projet principal
// Lancer : npx hardhat --config audit/echidna/hardhat.config.js compile
const path = require("path");

module.exports = {
  solidity: { version: "0.8.28", settings: { evmVersion: "cancun" } },
  paths: {
    root: path.join(__dirname, "..", ".."),
    sources: path.join(__dirname, "contracts"),
    artifacts: path.join(__dirname, "artifacts"),
    cache: path.join(__dirname, "cache"),
  },
};
