const fs = require("fs");
const path = require("path");
const {ethers} = require("ethers");
const {
    NETWORK_MAPPING,
    PROVIDER_URLS,
    NS_ADDRESS,

    NSAbi,
    ResolverAbi,
} = require('../params');
const { Logger } = require('./log');
const { FlatDirectory } = require("gethstorage-sdk");

function isPrivateKey(key) {
    try {
        if (typeof (key) === "string" && !key.startsWith("0x")) {
            key = "0x" + key;
        }
        return ethers.isHexString(key, 32);
    } catch (error) {
        return false;
    }
}

async function getChainIdByRpc(rpc) {
    if (!rpc) {
        return;
    }
    let provider;
    try {
        // Constructing the provider validates the URL and can throw synchronously
        // (e.g. a malformed value), so it must stay inside the try block.
        provider = new ethers.JsonRpcProvider(rpc);
        const network = await provider.getNetwork();
        return Number(network.chainId);
    } catch (e) {
        // An unreachable/misconfigured RPC must not surface as an unhandled rejection.
        Logger.error(`无法从 RPC ${rpc} 获取 chainId：${e.shortMessage || e.message || e}`);
        Logger.error("请检查 RPC 地址，并确认节点可访问。");
        return;
    } finally {
        // The provider is throwaway: release it so a dead node cannot keep the CLI alive.
        if (provider) provider.destroy();
    }
}

// return address or eip3770 address
async function getWebHandler(domain, rpc, chainId, defaultChainId, isBr = true) {
    // get web handler address, domain is address, xxx.ens, xxx.w3q

    if (typeof chainId === 'boolean') {
        Logger.error("chainId 无效：--chainId 缺少取值，请提供数字形式的 chainId。");
        return;
    }
    // `--rpc` is declared with an optional value, so Commander passes `true` when
    // the flag is used without an address.
    if (typeof rpc === 'boolean') {
        Logger.error("rpc 无效：--rpc 缺少取值，请提供节点地址。");
        return;
    }
    // `--address` is declared with an optional value too: `true` would reach
    // `domain.split(':')` below and throw a TypeError instead of a clear error.
    if (typeof domain === 'boolean') {
        Logger.error("地址无效：--address 缺少取值，请提供 0x 合约地址或 ENS 域名。");
        return;
    }
    // Whether the network was explicitly chosen by the user, or falls back to defaults.
    const isChainIdProvided = chainId !== undefined && chainId !== null && chainId !== '';
    const isRpcProvided = rpc !== undefined && rpc !== null && rpc !== '';

    // get chain id by short name
    let snChainId;
    let address;
    const domains = domain.split(":");
    if (domains.length > 1) {
        snChainId = NETWORK_MAPPING[domains[0]];
        if (!snChainId) {
            Logger.error(`短链名无效：${domains[0]} 不在网络映射表中。`);
            return;
        }
        address = domains[1];
    } else {
        address = domain;
    }

    // Validate the format before touching the network: a malformed --chainId
    // must be reported as such even when the RPC is unreachable.
    if (chainId !== undefined && chainId !== null && chainId !== '') {
        chainId = Number(chainId);
        if (!Number.isInteger(chainId) || chainId <= 0) {
            Logger.error("chainId 无效，仅支持数字形式的 chainId。");
            return;
        }
    }

    // get rpc chain id
    const rpcChainId = await getChainIdByRpc(rpc);

    // An explicitly provided RPC that does not answer must abort the command:
    // continuing would hand the dead endpoint to the SDK, where ethers retries
    // network detection forever and the process hangs instead of failing.
    if (isRpcProvided && rpcChainId === undefined) {
        return;
    }

    // get chain id
    if (chainId) {
        if (snChainId && chainId !== snChainId) {
            Logger.error(`冲突：传入的 chainId（${chainId}）与短链名对应的 chainId（${snChainId}）不一致。`);
            return;
        }
        if (rpcChainId && chainId !== rpcChainId) {
            Logger.error(`冲突：传入的 chainId（${chainId}）与 RPC 返回的 chainId（${rpcChainId}）不一致。`);
            return;
        }
    } else if (snChainId) {
        if (rpcChainId && snChainId !== rpcChainId) {
            Logger.error(`冲突：短链名对应的 chainId（${snChainId}）与 RPC 返回的 chainId（${rpcChainId}）不一致。`);
            return;
        }
        chainId = snChainId;
    } else if (rpcChainId) {
        chainId = rpcChainId;
    } else {
        chainId = defaultChainId;
    }

    // get rpc
    let providerUrl = rpc || PROVIDER_URLS[chainId];
    if (!providerUrl) {
        Logger.error(`chainId ${chainId} 没有可用的 RPC，请提供有效的 RPC 地址。`);
        return;
    }

    // address
    const ethAddrReg = /^0x[0-9a-fA-F]{40}$/;
    if (ethAddrReg.test(address)) {
        Logger.info(`RPC 地址：${providerUrl}`);
        Logger.info(`chainId：${chainId}`);
        Logger.info(`合约地址：${address}`);
        if (isBr) Logger.log('');
        return { providerUrl, chainId, address };
    }

    // .eth domain
    let nameServiceContract = NS_ADDRESS[chainId];
    if (!nameServiceContract) {
        Logger.error(`域名 ${domain} 不支持 Name Service。`);
        return;
    }
    let webHandler;
    const provider = new ethers.JsonRpcProvider(providerUrl);
    try {
        const nameHash = ethers.namehash(address);
        const nsContract = new ethers.Contract(nameServiceContract, NSAbi, provider);
        const resolver = await nsContract.resolver(nameHash);
        const resolverContract = new ethers.Contract(resolver, ResolverAbi, provider);
        webHandler = await resolverContract.text(nameHash, "contentcontract");
    } catch (e) {
        Logger.error(`无法解析域名 ${domain}。`);
        return;
    } finally {
        // The provider is throwaway: release it so a dead node cannot keep the CLI alive.
        provider.destroy();
    }

    // address
    if (ethAddrReg.test(webHandler)) {
        Logger.info(`RPC 地址：${providerUrl}`);
        Logger.info(`chainId：${chainId}`);
        Logger.info(`合约地址：${webHandler}`);
        if (isBr) Logger.log('');
        return { providerUrl, chainId, address: webHandler };
    }

    //  short name, eg: eth:0x111.1111
    const short = webHandler.split(":");
    let shortAdd, shortName;
    if (short.length > 1) {
        shortName = short[0];
        shortAdd = short[1];
        if (!ethAddrReg.test(shortAdd)) {
            Logger.error(`Ethereum 地址无效：${shortAdd}`);
            return;
        }
        const newChainId = NETWORK_MAPPING[shortName];
        if (!newChainId) {
            Logger.error(`未知网络：${shortName}`);
            return;
        }

        // A short-name record points to another chain: only switch implicitly when the
        // user did not pin the network, otherwise the two choices conflict.
        if (chainId !== newChainId) {
            if (isChainIdProvided || isRpcProvided) {
                const provided = [];
                if (isChainIdProvided) provided.push(`--chainId ${chainId}`);
                if (isRpcProvided) provided.push(`--rpc ${rpc}`);
                Logger.error(`冲突：${domain} 的 contentcontract 记录指向 chainId ${newChainId}（短链名：${shortName}），与传入的 ${provided.join(' 和 ')} 不一致。请提供与之匹配的 --rpc/--chainId。`);
                return;
            }
            providerUrl = PROVIDER_URLS[newChainId];
            if (!providerUrl) {
                Logger.error(`chainId ${newChainId} 没有可用的 RPC，请提供有效的 RPC 地址。`);
                return;
            }
        }
        Logger.info(`RPC 地址：${providerUrl}`);
        Logger.info(`chainId：${newChainId}`);
        Logger.info(`合约地址：${shortAdd}`);
        if (isBr) Logger.log('');
        return {
            providerUrl: providerUrl,
            chainId: newChainId,
            address: shortAdd
        };
    }
    Logger.error(`contentcontract 记录格式无效：${webHandler}。`);
}

function recursiveFiles(dir, basePath) {
    let filePools = [];
    // lstat (not stat) at the top level too: a path passed directly with -f
    // can itself be a symlink, and following it would upload (and pay for) the
    // target while every symlink nested inside a directory is already skipped.
    const fileStat = fs.lstatSync(dir);
    if (fileStat.isSymbolicLink()) {
        Logger.warning(`已跳过符号链接：${dir}`);
        return filePools;
    }
    if (fileStat.isFile()) {
        filePools.push({path: dir, name: path.basename(dir), size: fileStat.size});
        return filePools;
    }

    const files = fs.readdirSync(dir);
    for (let file of files) {
        const filePath = path.join(dir, file);
        // Do not follow symlinks/junctions: a cyclic link would recurse forever,
        // and a link to the same file would be uploaded (and paid for) twice.
        const entryStat = fs.lstatSync(filePath);
        if (entryStat.isSymbolicLink()) {
            Logger.warning(`已跳过符号链接：${filePath}`);
            continue;
        }
        if (entryStat.isDirectory()) {
            const pools = recursiveFiles(filePath, `${basePath}${file}/`);
            filePools = filePools.concat(pools);
        } else {
            filePools.push({path: filePath, name: `${basePath}${file}`, size: entryStat.size});
        }
    }
    return filePools;
}

function formatDuration(seconds) {
    let remainingMs = Math.round(seconds * 1000);
    if (remainingMs < 1000) {
        return `${remainingMs} 毫秒`;
    }

    const parts = [];
    const units = [
        ['天', 86400000],
        ['小时', 3600000],
        ['分钟', 60000],
    ];
    for (const [name, unitMs] of units) {
        const value = Math.floor(remainingMs / unitMs);
        if (value > 0) {
            parts.push(`${value} ${name}`);
            remainingMs -= value * unitMs;
        }
    }
    if (remainingMs > 0 || parts.length === 0) {
        const value = remainingMs / 1000;
        parts.push(`${value} 秒`);
    }
    return parts.join(' ');
}

// FlatDirectory only lets the contract owner write. Checking ownership up front
// turns a cryptic `execution reverted` during gas estimation into an actionable
// message. Contracts without owner() are simply skipped.
const checkUploadPermission = async (rpc, address, privateKey) => {
    const provider = new ethers.JsonRpcProvider(rpc);
    try {
        const wallet = new ethers.Wallet(privateKey.startsWith('0x') ? privateKey : '0x' + privateKey);
        const contract = new ethers.Contract(address, ['function owner() view returns (address)'], provider);
        const owner = await contract.owner();
        if (owner.toLowerCase() !== wallet.address.toLowerCase()) {
            Logger.error(`当前私钥地址 ${wallet.address} 不是该合约的 owner（owner 为 ${owner}）。`);
            Logger.error('FlatDirectory 只允许 owner 写入，gas 估算和上传都会因此回滚；请改用部署该合约时的私钥。');
            return false;
        }
        return true;
    } catch (e) {
        // owner() missing or RPC hiccup: do not block the upload on the pre-check.
        return true;
    } finally {
        provider.destroy();
    }
};

// Map well-known custom revert selectors to a readable explanation.
const explainRevert = (e) => {
    const text = `${e?.message ?? ''} ${e?.data ?? ''} ${e?.cause?.data ?? ''} ${e?.error?.data ?? ''}`;
    if (text.includes('0x118cdaa7')) {
        return '回滚原因为 OwnableUnauthorizedAccount：当前私钥不是合约 owner，请使用部署合约时的私钥。';
    }
    return null;
};

const createSDK = async (rpc, privateKey, address, ethStorageRpc) => {
    try {
        return await FlatDirectory.create({ rpc, privateKey, address, ethStorageRpc });
    } catch (e) {
        if (e.message.includes('The current SDK no longer supports this contract version')) {
            const match = e.message.match(/\(([\d\.]+)\)/);
            const contractVersion = match ? match[1] : 'unknown';

            let cliSuggestion;
            if (contractVersion === '1.0.0') {
                cliSuggestion = 'gethfs-cli v2.0';
            } else {
                cliSuggestion = 'gethfs-cli v1.x';
            }

            Logger.error(
                `初始化 SDK 失败：不支持该合约版本（${contractVersion}）。\n` +
                `请选择以下任一方式：\n` +
                `  1) 部署一个新的兼容合约；\n` +
                `  2) 改用 ${cliSuggestion} 与该合约交互。`
            );
        } else {
            Logger.error(`SDK 初始化失败，请检查参数与网络。详情：${e.message}`);
        }
        return null;
    }
}

module.exports = {
    isPrivateKey,
    getChainIdByRpc,
    getWebHandler,
    recursiveFiles,
    formatDuration,
    checkUploadPermission,
    explainRevert,
    createSDK
}
