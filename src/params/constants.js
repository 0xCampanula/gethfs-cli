// chain id
const ETHEREUM_CHAIN_ID = 1;
const SEPOLIA_CHAIN_ID = 11155111;
// qkc l2
const QUARKCHAIN_L2_MAINNET_CHAIN_ID = 100011;

// Short names follow chainlist.wtf (chainid.network data). Entries whose
// chainlist short name contains uppercase letters are lowercased here so the
// mapping stays case-insensitive in practice: Fuji -> fuji,
// PentagonChain -> pentagonchain. Entries are kept in ascending chain ID order;
// the chainlist command relies on this declaration order directly.
const NETWORK_MAPPING = {
    eth: ETHEREUM_CHAIN_ID,               // Ethereum Mainnet
    oeth: 10,                             // OP Mainnet
    bnb: 56,                              // BNB Smart Chain Mainnet
    bnbt: 97,                             // BNB Smart Chain Testnet
    gno: 100,                             // Gnosis
    pol: 137,                             // Polygon Mainnet
    manta: 169,                           // Manta Pacific Mainnet
    lens: 232,                            // Lens
    zksync: 324,                          // zkSync Mainnet
    appchain: 466,                        // AppChain
    wc: 480,                              // World Chain
    river: 550,                           // River
    cfx: 1030,                            // Conflux eSpace
    'metis-andromeda': 1088,              // Metis Andromeda Mainnet
    playblock: 1829,                      // PlayBlock
    soneium: 1868,                        // Soneium
    wch: 1875,                            // Whitechain
    lightlink_phoenix: 1890,              // Lightlink Phoenix Mainnet
    ron: 2020,                            // Ronin Mainnet
    pentagonchain: 3344,                  // Pentagon Chain
    megaeth: 4326,                        // MegaETH Mainnet
    mantle: 5000,                         // Mantle
    base: 8453,                           // Base
    funki: 33979,                         // Funki
    adi: 36900,                           // ADI Chain
    arb1: 42161,                          // Arbitrum One
    fuji: 43113,                          // Avalanche Fuji Testnet
    avax: 43114,                          // Avalanche C-Chain
    linea: 59144,                         // Linea
    pepuv2: 97741,                        // Pepe Unchained V2
    'qkc-l2': QUARKCHAIN_L2_MAINNET_CHAIN_ID, // QuarkChain L2 Mainnet
    'tko-mainnet': 167000,                // Taiko
    xai: 660279,                          // Xai Mainnet
    facet: 1027303,                       // Facet
    sep: SEPOLIA_CHAIN_ID,                // Ethereum Sepolia
}

// Display names for the `chainlist` command, keyed by chain id.
const CHAIN_NAMES = {
    1: 'Ethereum Mainnet',
    10: 'OP Mainnet',
    56: 'BNB Smart Chain',
    97: 'BNB Smart Chain Testnet',
    100: 'Gnosis',
    137: 'Polygon Mainnet',
    169: 'Manta Pacific Mainnet',
    232: 'Lens',
    324: 'zkSync Mainnet',
    466: 'AppChain',
    480: 'World Chain',
    550: 'River',
    1030: 'Conflux eSpace',
    1088: 'Metis Andromeda Mainnet',
    1829: 'PlayBlock',
    1868: 'Soneium',
    1875: 'Whitechain',
    1890: 'Lightlink Phoenix Mainnet',
    2020: 'Ronin Mainnet',
    3344: 'Pentagon Chain',
    8453: 'Base',
    33979: 'Funki',
    36900: 'ADI Chain',
    42161: 'Arbitrum One',
    43113: 'Avalanche Fuji Testnet',
    43114: 'Avalanche C-Chain',
    4326: 'MegaETH Mainnet',
    5000: 'Mantle',
    59144: 'Linea',
    97741: 'Pepe Unchained V2',
    100011: 'QuarkChain L2 Mainnet',
    1027303: 'Facet',
    167000: 'Taiko',
    660279: 'Xai Mainnet',
    11155111: 'Sepolia Testnet',
}

// Default public RPC per chain, probed for a matching eth_chainId before use.
const PROVIDER_URLS = {
    [ETHEREUM_CHAIN_ID]: 'https://eth.api.pocket.network',
    [SEPOLIA_CHAIN_ID]: 'https://sepolia.rpc.thirdweb.com',
    10: 'https://op.api.pocket.network',
    42161: 'https://arb1.arbitrum.io/rpc',
    56: 'https://bsc.publicnode.com',
    97: 'https://bsc-testnet.publicnode.com',
    43114: 'https://api.avax.network/ext/bc/C/rpc',
    43113: 'https://api.avax-test.network/ext/bc/C/rpc',
    [QUARKCHAIN_L2_MAINNET_CHAIN_ID]: 'https://100011.rpc.thirdweb.com',
    137: 'https://polygon-bor-rpc.publicnode.com',
    8453: 'https://base-rpc.publicnode.com',
    100: 'https://rpc.gnosischain.com',
    169: 'https://pacific-rpc.manta.network/http',
    4326: 'https://mainnet.megaeth.com/rpc',
    5000: 'https://rpc.mantle.xyz',
    59144: 'https://rpc.linea.build',
    324: 'https://mainnet.era.zksync.io',
    36900: 'https://rpc.adifoundation.ai',
    167000: 'https://rpc.mainnet.taiko.xyz',
    1027303: 'https://mainnet.facet.org',
    232: 'https://232.rpc.thirdweb.com',
    1875: 'https://rpc.whitechain.io',
    480: 'https://worldchain-mainnet.g.alchemy.com/public',
    2020: 'https://api.roninchain.com/rpc',
    1088: 'https://andromeda.metis.io/?owner=1088',
    1868: 'https://1868.rpc.thirdweb.com',
    3344: 'https://rpc.pentagon.games',
    1890: 'https://replicator.phoenix.lightlink.io/rpc/v1',
    97741: 'https://rpc-pepu-v2-mainnet-0.t.conduit.xyz',
    660279: 'https://xai-chain.net/rpc',
    466: 'https://rpc.appchain.xyz/http',
    550: 'https://mainnet.rpc.river.build',
    33979: 'https://rpc-mainnet.funkichain.com',
    1030: 'https://evm.confluxrpc.com',
    1829: 'https://rpc.playblock.io',
}

// Approximate block production intervals in seconds, sampled from recent
// blocks through each network's public RPC. These are estimation baselines,
// not finality guarantees; network upgrades may change them over time.
const BLOCK_TIME_SECONDS = {
    1: 12,          // Ethereum
    11155111: 12,   // Sepolia
    10: 2,          // OP Mainnet
    42161: 0.25,    // Arbitrum One
    56: 0.75,       // BSC Mainnet
    97: 0.75,       // BSC Testnet
    43114: 1.03,    // Avalanche C-Chain
    43113: 1.02,    // Avalanche Fuji
    137: 2,         // Polygon
    100011: 5.85,   // QuarkChain L2
    100: 4.8,       // Gnosis
    8453: 2,        // Base
    169: 10,        // Manta Pacific
    4326: 0.063,    // MegaETH
    5000: 1.45,     // Mantle
    59144: 0.5,     // Linea
    324: 1,         // zkSync
    36900: 1.27,    // ADI Chain
    167000: 0.1,    // Taiko
    1027303: 0.51,  // Facet
    232: 1.15,      // Lens
    1875: 2,        // Whitechain
    480: 2,         // World Chain
    2020: 3,        // Ronin
    1088: 0.031,    // Metis Andromeda
    1868: 2,        // Soneium
    3344: 2,        // Pentagon Chain
    1890: 0.5,      // Lightlink
    97741: 1,       // Pepe Unchained V2
    660279: 0.3,    // Xai
    466: 0.1,       // AppChain
    550: 0.25,      // River
    33979: 2,       // Funki
    1030: 0.5,      // Conflux eSpace
    1829: 0.5,      // PlayBlock
}

const NS_ADDRESS = {
    [ETHEREUM_CHAIN_ID]: '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e',
    [SEPOLIA_CHAIN_ID]: '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e',
}

const DEFAULT_THREAD_POOL_SIZE_LOW = 6;
const DEFAULT_THREAD_POOL_SIZE_HIGH = 15;

module.exports = {
    NETWORK_MAPPING,
    CHAIN_NAMES,
    PROVIDER_URLS,
    BLOCK_TIME_SECONDS,
    NS_ADDRESS,

    ETHEREUM_CHAIN_ID,
    QUARKCHAIN_L2_MAINNET_CHAIN_ID,

    DEFAULT_THREAD_POOL_SIZE_LOW,
    DEFAULT_THREAD_POOL_SIZE_HIGH
}
