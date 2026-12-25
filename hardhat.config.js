require("@nomicfoundation/hardhat-toolbox");

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.28",
    settings: {
      // Version de l'EVM fixée : OpenZeppelin 5 utilise des instructions de Cancun
      evmVersion: "cancun",
    },
  },
  // Sous Windows, "g:" et "G:" désignent le même disque, mais Node y voit deux dossiers :
  // Chai serait chargé deux fois et les tests échoueraient. On garde un chemin unique.
  paths: { root: __dirname },
  // Aucun réseau public n'est configuré : tout reste en local
  defaultNetwork: "hardhat",
  networks: {
    hardhat: {
      mining: {
        // Dans un bloc, les transactions sont triées par priorité de frais décroissante.
        // L'automine reste actif par défaut (tests) ; les scripts d'attaque le désactivent.
        mempool: { order: "priority" },
      },
    },
  },
  // Rapport de gas, activé seulement si la variable REPORT_GAS vaut "true"
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
    noColors: true,
  },
};
