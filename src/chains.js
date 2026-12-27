// CHAINS THE WALLET CAN PAY OUT TO, besides Arc itself - the server-owned allowlist of the merged Swap (swap + bridge).
// USDC addresses: Circle's official list (developers.circle.com/stablecoins/usdc-contract-addresses), 2026-12-27; every
// 'relay' one also matches Relay's own GET /chains. BNB has no Circle-issued USDC: Relay lists the 18-decimal tokens.
// `slug` = Relay's chain name inside an order (read from live orders: 'bnb' and 'worldchain' differ from its GET /chains).
// EVM only: a Solana / Bitcoin / Tron address needs its own validation first.
const usdc = (address) => ({ USDC: { address, decimals: 6 } })

export const CHAINS = [
  { id: 8453,  name: 'Base',        via: 'relay', slug: 'base',        tokens: usdc('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913') },
  { id: 1,     name: 'Ethereum',    via: 'relay', slug: 'ethereum',    tokens: usdc('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48') },
  { id: 56,    name: 'BNB Chain',   via: 'relay', slug: 'bnb',         tokens: {
    USDT: { address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
    USDC: { address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
  } },
  { id: 42161, name: 'Arbitrum',    via: 'relay', slug: 'arbitrum',    tokens: usdc('0xaf88d065e77c8cC2239327C5EDb3A432268e5831') },
  { id: 137,   name: 'Polygon',     via: 'relay', slug: 'polygon',     tokens: usdc('0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359') },
  { id: 10,    name: 'Optimism',    via: 'relay', slug: 'optimism',    tokens: usdc('0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85') },
  { id: 43114, name: 'Avalanche',   via: 'relay', slug: 'avalanche',   tokens: usdc('0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E') },
  { id: 42220, name: 'Celo',        via: 'relay', slug: 'celo',        tokens: usdc('0xcebA9300f2b948710d2653dD7B07f33A8B32118C') },
  { id: 25,    name: 'Cronos',      via: 'relay', slug: 'cronos',      tokens: usdc('0x3D7F2C478aAfdB65542BCB44bCeeC05849999d2D') },
  { id: 999,   name: 'HyperEVM',    via: 'relay', slug: 'hyperevm',    tokens: usdc('0xb88339CB7199b77E23DB6E890353E22632Ba630f') },
  { id: 57073, name: 'Ink',         via: 'relay', slug: 'ink',         tokens: usdc('0x2D270e6886d130D724215A266106e6832161EAEd') },
  { id: 59144, name: 'Linea',       via: 'relay', slug: 'linea',       tokens: usdc('0x176211869cA2b568f2A7D4EE941E073a821EE1ff') },
  { id: 143,   name: 'Monad',       via: 'relay', slug: 'monad',       tokens: usdc('0x754704Bc059F8C67012fEd69BC8A327a5aafb603') },
  { id: 2818,  name: 'Morph',       via: 'relay', slug: 'morph',       tokens: usdc('0xCfb1186F4e93D60E60a8bDd997427D1F33bc372B') },
  { id: 1672,  name: 'Pharos',      via: 'relay', slug: 'pharos',      tokens: usdc('0xC879C018dB60520F4355C26eD1a6D572cdAC1815') },
  { id: 9745,  name: 'Plasma',      via: 'relay', slug: 'plasma',      tokens: usdc('0x2d661C89D812261039AF9764eceaAee884f5F67F') },
  { id: 98866, name: 'Plume',       via: 'relay', slug: 'plume',       tokens: usdc('0x222365EF19F7947e5484218551B56bb3965Aa7aF') },
  { id: 146,   name: 'Sonic',       via: 'relay', slug: 'sonic',       tokens: usdc('0x29219dd400f2Bf60E5a23d13Be72B486D4038894') },
  { id: 130,   name: 'Unichain',    via: 'relay', slug: 'unichain',    tokens: usdc('0x078D782b760474a361dDA0AF3839290b0EF57AD6') },
  { id: 480,   name: 'World Chain', via: 'relay', slug: 'worldchain',  tokens: usdc('0x79A02482A880bCE3F13e09Da970dC34db4CD24d1') },
  { id: 196,   name: 'X Layer',     via: 'relay', slug: 'xlayer',      tokens: usdc('0xB6CEceAB302E2E4948951eE7843FC24E92933061') },
  // Not on Relay → Circle CCTP V2 with the Forwarding Service (Circle mints on the other side, the receiver needs no gas).
  { id: 1329,  name: 'Sei',         via: 'cctp',  domain: 16,          tokens: usdc('0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392') },
  { id: 50,    name: 'XDC',         via: 'cctp',  domain: 18,          tokens: usdc('0xfA2958CB79b0491CC627c1557F441eF849Ca8eb1') },
  { id: 81224, name: 'Codex',       via: 'cctp',  domain: 12,          tokens: usdc('0xd996633a415985DBd7D6D12f4A4343E31f5037cf') },
  { id: 3343,  name: 'EDGE',        via: 'cctp',  domain: 28,          tokens: usdc('0x98d2919b9A214E6Fa5384AC81E6864bA686Ad74c') },
]

export const chainOf = (id) => CHAINS.find(c => c.id === Number(id)) || null
