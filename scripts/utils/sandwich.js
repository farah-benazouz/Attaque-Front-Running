const { ethers } = require("hardhat");

// Plus gros achat du bot qui laisse encore passer le swap de la victime (dichotomie)
async function findBestAmount(dex, victimAmount, minAmountOut, maxAmount) {
  const x = await dex.reserveEth();
  const y = await dex.reserveToken();
  let low = 0n;
  let high = maxAmount;
  while (high - low > ethers.parseEther("0.0001")) {
    const middle = (low + high) / 2n;
    const botTokens = await dex.getAmountOut(middle, x, y);
    const victimTokens = await dex.getAmountOut(victimAmount, x + middle, y - botTokens);
    if (victimTokens >= minAmountOut) low = middle;
    else high = middle;
  }
  return low;
}

module.exports = { findBestAmount };
