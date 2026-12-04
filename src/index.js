const fs = require('fs');
const path = require('path');
const ora = require("ora");
const readline = require('readline');
const { FlatDirectory, MAX_CHUNKS, DEFAULT_MAX_CHUNK_SIZE_KB, CONTRACT_MAX_CHUNK_SIZE, CALLDATA_CHUNK_OVERHEAD,
  LEGACY_GAS_CHAIN_IDS, FlatDirectoryAbi, utils } = require("gethstorage-sdk");
const { ethers } = require("ethers");
const {
  NETWORK_MAPPING,
  CHAIN_NAMES,
  PROVIDER_URLS,
  BLOCK_TIME_SECONDS,
  NS_ADDRESS,
  NSAbi,
  ResolverAbi,
  ETHEREUM_CHAIN_ID,
  QUARKCHAIN_L2_MAINNET_CHAIN_ID,
  DEFAULT_THREAD_POOL_SIZE_LOW,
  DEFAULT_THREAD_POOL_SIZE_HIGH
} = require('./params');
const {
  isPrivateKey,
  getChainIdByRpc,
  getWebHandler,
  formatDuration,
  Uploader,
  Logger,
  createSDK,
  checkUploadPermission,
  explainRevert
} = require('./utils');

const color = require('colors-cli/safe');
const error = color.red.bold;

// 中文字符在终端占两列，按显示宽度计算才能让表格列对齐。
const charWidth = (char) => (/[\u1100-\u115F\u2E80-\uA4CF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(char) ? 2 : 1);
const displayWidth = (text) => [...text].reduce((width, char) => width + charWidth(char), 0);
const padEndByWidth = (text, width) => text + ' '.repeat(Math.max(0, width - displayWidth(text)));
const padStartByWidth = (text, width) => ' '.repeat(Math.max(0, width - displayWidth(text))) + text;

const chainlist = () => {
  // NETWORK_MAPPING is declared in ascending chain ID order.
  const rows = Object.keys(NETWORK_MAPPING)
    .map((shortName) => {
      const chainId = NETWORK_MAPPING[shortName];
      return { name: CHAIN_NAMES[chainId] || 'Unknown', shortName, chainId };
    });

  const headers = ['区块链名称', '短链名', '链 ID'];
  const nameWidth = Math.max(displayWidth(headers[0]), ...rows.map((row) => displayWidth(row.name)));
  const shortWidth = Math.max(displayWidth(headers[1]), ...rows.map((row) => displayWidth(row.shortName)));
  const idWidth = Math.max(displayWidth(headers[2]), ...rows.map((row) => String(row.chainId).length));
  const formatRow = (name, shortName, chainId) =>
    `${padEndByWidth(name, nameWidth)}  ${padEndByWidth(shortName, shortWidth)}  ${padStartByWidth(chainId, idWidth)}`;

  Logger.log(formatRow(headers[0], headers[1], headers[2]));
  Logger.log('-'.repeat(nameWidth + 2 + shortWidth + 2 + idWidth));
  for (const row of rows) {
    Logger.log(formatRow(row.name, row.shortName, String(row.chainId)));
  }
};

const CHAIN_ID_DEFAULT = ETHEREUM_CHAIN_ID;

// Custom gas fees, in wei: EIP-1559 fields for EIP-1559 chains, gasPrice for legacy
// chains (e.g. BNB Chain). Integers only; unset values fall back to chain defaults.
// Returns undefined when the value is not set, null when it is invalid.
const parseWei = (name, value) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (!/^\d+$/.test(String(value))) {
    Logger.error(`参数 ${name} 无效，请提供以 wei 为单位的正整数。`);
    return null;
  }
  const wei = BigInt(value);
  if (wei <= 0n) {
    Logger.error(`参数 ${name} 无效，请提供以 wei 为单位的正整数。`);
    return null;
  }
  return wei;
};

// Base-fee multiplier as a percentage (120 = 1.2x). A value below 100 would
// set maxFeePerGas under the current base fee, guaranteeing rejection.
const parseGasIncrease = (value) => {
  if (value === undefined || value === null || value === '') return undefined;
  const percent = Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(percent) || percent < 100) {
    Logger.error("参数 --gasIncrease 无效，请提供不小于 100 的整数（120 表示 base fee 的 1.2 倍）。");
    return null;
  }
  return percent;
};

// `--estimate` is an optional-value option: Commander passes `true` for `-e`
// and a string otherwise, so `--estimate false` must not count as enabled.
const parseEstimate = (value) => {
  if (value === undefined || value === null || value === '') return false;
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  Logger.error("参数 --estimate 无效，请使用 --estimate（开启估算）或 --estimate false（关闭估算）。");
  return null;
};

// `-f/--file` is declared with an optional value, so Commander passes `true`
// when the flag is used without a path; without this guard that boolean would
// reach fs/path/SDK calls and surface as an internal English error.
const hasInvalidFileArg = (file) => {
  if (typeof file !== 'boolean') return false;
  Logger.error("文件无效：-f/--file 缺少取值，请提供文件路径或名称。");
  return true;
};

// Build the SDK gas fee options from CLI values; null means invalid input.
const resolveGasFeeOptions = (maxFeePerGas, maxPriorityFeePerGas, gasPrice, gasIncrease) => {
  const gasFee = {};
  const fee = parseWei('--fee', maxFeePerGas);
  if (fee === null) return null;
  if (fee !== undefined) gasFee.maxFeePerGas = fee;
  const tip = parseWei('--priorityFee', maxPriorityFeePerGas);
  if (tip === null) return null;
  if (tip !== undefined) gasFee.maxPriorityFeePerGas = tip;
  const legacy = parseWei('--gasPrice', gasPrice);
  if (legacy === null) return null;
  if (legacy !== undefined) gasFee.gasPrice = legacy;
  const increase = parseGasIncrease(gasIncrease);
  if (increase === null) return null;
  if (increase !== undefined) gasFee.gasIncrease = increase;
  if (gasFee.gasPrice !== undefined && (gasFee.maxFeePerGas !== undefined || gasFee.maxPriorityFeePerGas !== undefined)) {
    Logger.error("gas fee 参数冲突：--gasPrice 不能与 --fee/--priorityFee 同时使用。");
    return null;
  }
  if (gasFee.gasIncrease !== undefined && gasFee.maxFeePerGas !== undefined) {
    Logger.error("gas fee 参数冲突：--gasIncrease 只用于推导默认最高费用，不能与 --fee 同时使用。");
    return null;
  }
  return gasFee;
};

// Shared chain/RPC resolution for commands that do not accept ENS short names.
const resolveNetwork = async (chainId, rpc) => {
  if (typeof chainId === 'boolean') {
    Logger.error("chainId 无效：--chainId 缺少取值，请提供数字形式的 chainId。");
    return null;
  }
  if (typeof rpc === 'boolean') {
    Logger.error("rpc 无效：--rpc 缺少取值，请提供节点地址。");
    return null;
  }

  if (chainId) {
    chainId = Number(chainId);
    if (!Number.isInteger(chainId)) {
      Logger.error("chainId 无效，仅支持数字形式的 chainId。");
      return null;
    }
    const rpcChainId = await getChainIdByRpc(rpc);
    // A provided-but-dead RPC must abort (ethers would retry it forever).
    if (rpc && rpcChainId === undefined) return null;
    if (rpcChainId && rpcChainId !== chainId) {
      Logger.error(`chainId 冲突：参数传入 ${chainId}，RPC 返回 ${rpcChainId}。`);
      return null;
    }
  } else if (rpc) {
    chainId = await getChainIdByRpc(rpc);
    if (chainId === undefined) return null;
  } else {
    chainId = CHAIN_ID_DEFAULT;
  }

  const providerUrl = rpc || PROVIDER_URLS[chainId];
  if (!providerUrl) {
    Logger.error("该网络必须指定 RPC，请传入 --rpc 后重试。");
    return null;
  }
  return { chainId, providerUrl };
};

// **** external function ****
const createDirectory = async (key, chainId, rpc) => {
  if (!isPrivateKey(key)) {
    Logger.error("私钥无效。");
    return;
  }

  const network = await resolveNetwork(chainId, rpc);
  if (!network) return;
  chainId = network.chainId;
  const providerUrl = network.providerUrl;

  Logger.info(`使用的 chainId：${chainId}`);
  Logger.info(`使用的 RPC 地址：${providerUrl}`);
  Logger.log('');
  const fd = await FlatDirectory.create({
    rpc: providerUrl,
    privateKey: key,
  });
  const address = await fd.deploy();
  if (address) {
    Logger.success("合约部署成功。");
  } else {
    Logger.error("合约部署失败。");
    process.exitCode = 1;
  }
};

const register = async (key, contractAddress, ensDomain, chainId, rpc, maxFeePerGas, maxPriorityFeePerGas, gasPrice, gasIncrease) => {
  if (!isPrivateKey(key)) {
    Logger.error("私钥无效。");
    return;
  }
  const gasFee = resolveGasFeeOptions(maxFeePerGas, maxPriorityFeePerGas, gasPrice, gasIncrease);
  if (gasFee === null) {
    return;
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(contractAddress || '')) {
    Logger.error("合约地址无效。");
    return;
  }
  let targetAddress;
  try {
    targetAddress = ethers.getAddress(contractAddress);
  } catch (e) {
    Logger.error("合约地址校验和不正确。");
    return;
  }
  if (!ensDomain) {
    Logger.error("ENS 域名无效。");
    return;
  }

  // The full name is required (e.g. abc.eth); subdomains such as sub.abc.eth are supported.
  const domain = ensDomain.trim();
  const labels = domain.split('.');
  if (labels.length < 2 || labels.some((label) => label.length === 0)) {
    Logger.error(`ENS 域名无效：${ensDomain}，请提供完整域名，例如 abc.eth。`);
    return;
  }
  let node;
  try {
    node = ethers.namehash(domain);
  } catch (e) {
    Logger.error(`ENS 域名无效：${ensDomain}。`);
    return;
  }

  const network = await resolveNetwork(chainId, rpc);
  if (!network) return;
  chainId = network.chainId;
  const providerUrl = network.providerUrl;

  // ENS is only deployed on Ethereum mainnet and Sepolia in this CLI.
  const registryAddress = NS_ADDRESS[chainId];
  if (!registryAddress) {
    Logger.error(`chainId ${chainId} 不支持注册 ENS，目前仅支持 Ethereum 主网与 Sepolia。`);
    return;
  }

  Logger.info(`使用的 chainId：${chainId}`);
  Logger.info(`使用的 RPC 地址：${providerUrl}`);
  Logger.info(`ENS 域名：${domain}`);
  Logger.info(`合约地址：${targetAddress}`);
  Logger.log('');

  const provider = new ethers.JsonRpcProvider(providerUrl);

  // A registration that points to an address without code would silently break resolution.
  let contractCode;
  try {
    contractCode = await provider.getCode(targetAddress);
  } catch (e) {
    Logger.error(`无法读取地址 ${targetAddress} 上的合约：${e.shortMessage || e.message}`);
    return;
  }
  if (contractCode === '0x') {
    Logger.error(`chainId ${chainId} 上的 ${targetAddress} 没有部署合约。`);
    return;
  }

  let resolverAddress;
  try {
    const nsContract = new ethers.Contract(registryAddress, NSAbi, provider);
    resolverAddress = await nsContract.resolver(node);
  } catch (e) {
    Logger.error(`无法读取 ${domain} 的 ENS resolver：${e.message}`);
    return;
  }
  if (!resolverAddress || resolverAddress === ethers.ZeroAddress) {
    Logger.error(`ENS 域名 ${domain} 没有 resolver，请确认该域名已注册并已设置 resolver。`);
    return;
  }

  const wallet = new ethers.Wallet(key);
  const data = new ethers.Interface(ResolverAbi).encodeFunctionData("setText", [node, "contentcontract", targetAddress]);

  // Simulate first: an unauthorized write would revert on-chain and still burn gas.
  try {
    await provider.call({ from: wallet.address, to: resolverAddress, data });
  } catch (e) {
    Logger.error(`无法设置 ${domain} 的 contentcontract 记录：${e.shortMessage || e.message}`);
    Logger.error(`请确认 ${domain} 归属于 ${wallet.address}，且其 resolver 支持 setText。`);
    return;
  }

  try {
    const sender = new utils.TxSender(providerUrl, key);
    // Fee resolution hits the node: an unreachable RPC must not crash with a stack trace.
    const fees = await sender.resolveGasFees(gasFee);
    const tx = { to: resolverAddress, data };
    if (fees.type === 'eip1559') {
      tx.maxFeePerGas = fees.maxFeePerGas;
      tx.maxPriorityFeePerGas = fees.maxPriorityFeePerGas;
    } else {
      tx.gasPrice = fees.gasPrice;
    }

    const response = await sender.sendTx(tx);
    Logger.info(`交易哈希：${response.hash}`);
    const receipt = await sender.waitForReceipt(response.hash);
    if (!receipt) {
      Logger.error("交易在打包前被丢弃或被替换。");
      return;
    }
    if (receipt.status === 1) {
      Logger.success(`ENS 域名 ${domain} 现已指向 ${targetAddress}。`);
    } else {
      Logger.error("注册交易已回滚。");
    }
  } catch (e) {
    Logger.error(`注册失败：${e.shortMessage || e.message}`);
  }
};

const setDefault = async (key, domain, filename, rpc, chainId) => {
  if (!isPrivateKey(key)) {
    Logger.error("私钥无效。");
    return;
  }
  if (!domain) {
    Logger.error("域名或地址无效。");
    return;
  }
  if (hasInvalidFileArg(filename)) {
    return;
  }
  if (!filename) {
    Logger.error("文件名无效。");
    return;
  }

  const handler = await getHandler(domain, rpc, chainId);
  if (!handler) return;

  const { providerUrl, address } = handler;
  const fd = await createSDK(providerUrl, key, address);
  if (!fd) return;

  const status = await fd.setDefault(filename);
  if (status) {
    Logger.success("默认文件设置成功。");
  } else {
    Logger.error("默认文件设置失败。");
    process.exitCode = 1;
  }
};

const remove = async (key, domain, fileName, rpc, chainId) => {
  if (!isPrivateKey(key)) {
    Logger.error("私钥无效。");
    return;
  }
  if (!domain) {
    Logger.error("域名或地址无效。");
    return;
  }
  if (hasInvalidFileArg(fileName)) {
    return;
  }
  if (!fileName) {
    Logger.error("文件名无效。");
    return;
  }

  const handler = await getHandler(domain, rpc, chainId);
  if (!handler) return;

  Logger.info(`正在删除文件：${fileName}`);
  const { providerUrl, address } = handler;
  const fd = await createSDK(providerUrl, key, address);
  if (!fd) return;

  const status = await fd.remove(fileName);
  if (status) {
    Logger.success("文件删除成功。");
  } else {
    Logger.error("文件删除失败。");
    process.exitCode = 1;
  }
}

const download = async (domain, fileName, rpc, chainId) => {
  if (!domain) {
    Logger.error("域名或地址无效。");
    return;
  }
  if (hasInvalidFileArg(fileName)) {
    return;
  }
  if (!fileName) {
    Logger.error("文件名无效。");
    return;
  }

  const handler = await getHandler(domain, rpc, chainId, false);
  if (!handler) return;

  // Resolve within cwd: block path traversal (fileName comes from an on-chain key).
  const cwd = process.cwd();
  const savePath = path.resolve(cwd, fileName);
  if (savePath !== cwd && !savePath.startsWith(cwd + path.sep)) {
    Logger.error("文件名无效：该路径超出当前目录范围。");
    return;
  }

  // Never touch the local file before the key is known to exist on-chain: a missing
  // key has 0 chunks and would otherwise "succeed" with an empty/failed download.
  let chunkCount;
  const provider = new ethers.JsonRpcProvider(handler.providerUrl);
  try {
    const contract = new ethers.Contract(handler.address, FlatDirectoryAbi, provider);
    const counts = await utils.getChunkCounts(contract, [fileName]);
    chunkCount = counts[0] ? counts[0].chunkCount : 0;
  } catch (e) {
    Logger.error(`无法读取 ${fileName} 的 chunk 数量：${e.shortMessage || e.message}`);
    process.exitCode = 1;
    return;
  } finally {
    provider.destroy();
  }
  if (!chunkCount) {
    Logger.error(`文件不存在：${fileName} 在链上的 chunk 数为 0，本地文件未做任何改动。`);
    process.exitCode = 1;
    return;
  }

  // replace rpc to eth storage
  const fd = await createSDK(handler.providerUrl, ethers.hexlify(ethers.randomBytes(32)), handler.address, handler.providerUrl);
  if (!fd) {
    return;
  }

  // Download into a side file: the target is only replaced once every byte is
  // verified, so a failed download never destroys the existing local file.
  const partPath = `${savePath}.part`;
  const removePart = () => {
    try {
      fs.unlinkSync(partPath);
    } catch (e) {
      // ignore, the partial file may already be gone
    }
  };
  fs.mkdirSync(path.dirname(savePath), { recursive: true });
  removePart();

  let downloadedChunks = 0;
  let writtenBytes = 0;
  let downloadFailed = false;
  await fd.download(fileName, {
    onProgress: (progress, count, chunk) => {
      fs.appendFileSync(partPath, chunk);
      downloadedChunks++;
      writtenBytes += chunk.length;
      Logger.log(`下载进度：${progress} / ${count}`);
    },
    onFail: (e) => {
      downloadFailed = true;
      removePart();
      const message = e?.message || String(e);
      const length = message.length;
      Logger.error(`下载失败：${length > 500 ? (message.substring(0, 245) + " ... " + message.substring(length - 245, length)) : message}`);
      const hint = explainRevert(e);
      if (hint) Logger.error(hint);
      process.exitCode = 1;
    },
    onFinish: () => {
      if (downloadFailed) return;
      let onDiskBytes = 0;
      try {
        onDiskBytes = fs.statSync(partPath).size;
      } catch (e) {
        onDiskBytes = 0;
      }
      // The SDK reports completion even for partial writes, so verify what reached disk.
      if (writtenBytes === 0 || downloadedChunks !== chunkCount || onDiskBytes !== writtenBytes) {
        Logger.error(`下载不完整：预期 ${chunkCount} 个 chunk，实际完成 ${downloadedChunks} 个（已写入 ${writtenBytes} 字节，磁盘上 ${onDiskBytes} 字节），本地文件未做任何改动。`);
        removePart();
        process.exitCode = 1;
        return;
      }
      // renameSync replaces the target atomically on the same filesystem.
      fs.renameSync(partPath, savePath);
      Logger.success(`下载完成：${savePath}（${writtenBytes} 字节）`);
    }
  });
}

const estimateAndUpload = async (key, domain, path, rpc, chainId, maxFeePerGas, maxPriorityFeePerGas, gasPrice, gasIncrease, threadPoolSize, estimateGas, chunkSize, maxChunkCount) => {
  if (!isPrivateKey(key)) {
    Logger.error("私钥无效。");
    return;
  }
  if (!domain) {
    Logger.error("域名或地址无效。");
    return;
  }
  if (hasInvalidFileArg(path)) {
    return;
  }
  if (!path) {
    Logger.error("文件路径无效。");
    return;
  }
  if (!fs.existsSync(path)) {
    Logger.error("文件或目录不存在。");
    return;
  }
  const estimateEnabled = parseEstimate(estimateGas);
  if (estimateEnabled === null) {
    return;
  }
  estimateGas = estimateEnabled;
  // Custom gas fees, in wei: EIP-1559 fields for EIP-1559 chains, gasPrice for legacy
  // chains (e.g. BNB Chain). Integers only; unset values fall back to chain defaults.
  const gasFee = resolveGasFeeOptions(maxFeePerGas, maxPriorityFeePerGas, gasPrice, gasIncrease);
  if (gasFee === null) {
    return;
  }
  // rxjs mergeMap never completes with a non-positive concurrency.
  let parsedThreadPoolSize;
  if (threadPoolSize !== undefined) {
    const size = Number(threadPoolSize);
    if (typeof threadPoolSize === 'boolean' || !Number.isInteger(size) || size <= 0) {
      Logger.error("线程池大小无效，请提供正整数。");
      return;
    }
    parsedThreadPoolSize = size;
  }
  // Commander passes `true` for an option declared as `[value]` when the flag
  // is present without a value; Number(true) would silently become 1.
  if (typeof chunkSize === 'boolean') {
    Logger.error("参数 --size 无效：缺少取值，请提供以 KB 为单位的正整数。");
    return;
  }
  if (typeof maxChunkCount === 'boolean') {
    Logger.error("参数 --maxChunks 无效：缺少取值，请提供正整数。");
    return;
  }
  chunkSize = chunkSize !== undefined && chunkSize !== null && chunkSize !== '' ? Number(chunkSize) : DEFAULT_MAX_CHUNK_SIZE_KB;
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
    Logger.error("chunk 大小无效，请提供以 KB 为单位的正整数。");
    return;
  }
  // writeChunkByCalldata reverts above the on-chain max payload.
  if (chunkSize * 1024 - CALLDATA_CHUNK_OVERHEAD > CONTRACT_MAX_CHUNK_SIZE) {
    const maxKB = Math.floor((CONTRACT_MAX_CHUNK_SIZE + CALLDATA_CHUNK_OVERHEAD) / 1024);
    Logger.error(`chunk 大小无效：最大支持 ${maxKB} KB。`);
    return;
  }
  maxChunkCount = maxChunkCount !== undefined && maxChunkCount !== null && maxChunkCount !== '' ? Number(maxChunkCount) : MAX_CHUNKS;
  if (!Number.isInteger(maxChunkCount) || maxChunkCount <= 0) {
    Logger.error("最大 chunk 数无效，请提供正整数。");
    return;
  }
  // The SDK silently caps the value; report the limit so the printed value is the real one.
  if (maxChunkCount > MAX_CHUNKS) {
    Logger.warning(`--maxChunks ${maxChunkCount} 超过上限，实际按 ${MAX_CHUNKS} 处理。`);
    maxChunkCount = MAX_CHUNKS;
  }

  const handler = await getHandler(domain, rpc, chainId, false);
  if (!handler) return;

  // Legacy chains price with a single gasPrice; a tip has no effect there.
  if (LEGACY_GAS_CHAIN_IDS.has(handler.chainId) && gasFee.maxPriorityFeePerGas !== undefined) {
    Logger.warning("当前链为 legacy 计费，--priorityFee 不生效；如需提高价格请使用 --gasPrice 或 --gasIncrease。");
  }
  // EIP-1559 chains ignore gasPrice in the SDK: drop it so it is neither used
  // nor reported as an effective value.
  if (!LEGACY_GAS_CHAIN_IDS.has(handler.chainId) && gasFee.gasPrice !== undefined) {
    Logger.warning("当前链为 EIP-1559 计费，--gasPrice 不生效，请使用 --fee/--priorityFee。");
    delete gasFee.gasPrice;
  }

  // Batch processing limit (chunk transactions are always sent strictly one at a time)
  let batchFetchLimit;
  if (parsedThreadPoolSize !== undefined) {
    batchFetchLimit = parsedThreadPoolSize;
  } else if (handler.chainId === QUARKCHAIN_L2_MAINNET_CHAIN_ID) {
    batchFetchLimit = DEFAULT_THREAD_POOL_SIZE_HIGH;
  } else {
    batchFetchLimit = DEFAULT_THREAD_POOL_SIZE_LOW;
  }
  Logger.info(`线程池大小：${batchFetchLimit}`);
  Logger.info(`chunk 大小：${chunkSize} KB`);
  Logger.info(`最大 chunk 数：${maxChunkCount}`);
  if (gasFee.maxFeePerGas !== undefined) Logger.info(`每单位 gas 最高费用：${gasFee.maxFeePerGas} wei`);
  if (gasFee.maxPriorityFeePerGas !== undefined) Logger.info(`每单位 gas 最高优先费：${gasFee.maxPriorityFeePerGas} wei`);
  if (gasFee.gasPrice !== undefined) Logger.info(`gas 价格：${gasFee.gasPrice} wei`);
  if (gasFee.gasIncrease !== undefined) Logger.info(`base fee 倍数：${gasFee.gasIncrease / 100} 倍`);
  Logger.log('');

  // query total cost
  const uploader = await Uploader.create(key, handler.providerUrl, handler.address, chunkSize, maxChunkCount);
  if (!uploader) {
    process.exitCode = 1;
    return;
  }

  // FlatDirectory writes are owner-only; fail fast with a readable reason
  // instead of an opaque estimateGas revert.
  if (!(await checkUploadPermission(handler.providerUrl, handler.address, key))) {
    process.exitCode = 1;
    return;
  }

  if (estimateGas) {
    // get cost
    const estimated = await estimateCost(uploader, path, gasFee, batchFetchLimit, BLOCK_TIME_SECONDS[handler.chainId]);
    if (!estimated) {
      Logger.error("估算失败，已中止上传（未发送任何交易）。");
      process.exitCode = 1;
      return;
    }
    if (!(await answer("是否继续？"))) return;
  }

  // upload
  await upload(uploader, path, gasFee, batchFetchLimit);
}
// **** external function ****

// **** internal function ****

const answer = async (text) => {
  // Non-interactive runs (CI, piped stdin) must never auto-confirm a paid action.
  if (!process.stdin.isTTY) {
    Logger.error(`无法询问「${text}」：stdin 不是 TTY，已自动取消，未发送任何交易。`);
    return false;
  }
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });

    let answered = false;
    // On EOF readline closes without invoking the question callback.
    rl.on('close', () => {
      if (answered) return;
      answered = true;
      Logger.warning(`「${text}」未收到输入，按“否”处理。`);
      resolve(false);
    });

    rl.question(text + ' (y/n) ', (input) => {
      answered = true;
      rl.close();
      // Only an explicit "y" confirms; an empty answer (including EOF) means no.
      resolve(input.trim().toLowerCase() === 'y');
    });
  });
}

const estimateCost = async (uploader, path, gasFee, threadPoolSize, blockTimeSeconds) => {
  const spin = ora('开始估算成本').start();
  try {
    const cost = await uploader.estimateCost(spin, path, gasFee, threadPoolSize);
    spin.succeed('成本估算进度：100%');

    Logger.log('');
    Logger.info(`文件总数：${error(cost.totalFileCount.toString())}`);
    Logger.info(`预计 gas 费用：${error(ethers.formatEther(cost.totalGasCost))} ETH`);
    Logger.info(`预计总费用：${error(ethers.formatEther(cost.totalStorageCost + cost.totalGasCost))} ETH`);
    if (blockTimeSeconds !== undefined) {
      const uploadTimeSeconds = cost.transactionCount * blockTimeSeconds;
      Logger.info(`预计上传时间：${error(formatDuration(uploadTimeSeconds))}`);
    } else {
      Logger.info('预计上传时间：无法估算（该链未配置区块时间）。');
    }
    Logger.info(`说明：gas 费用按当前区块的 base fee 估算，实际费用会随网络状况波动。`);
    Logger.info(`说明：上传时间按内置的近似区块时间推算，实际耗时受网络状况影响。`);
    return true;
  } catch (e) {
    Logger.log('');
    const message = e?.message || String(e);
    const length = message.length;
    Logger.log(length > 400 ? (message.substring(0, 200) + " ... " + message.substring(length - 190, length)) : message);
    Logger.error(e.value ? `gas 估算失败，出错文件：${e.value}` : 'gas 估算失败');
    const hint = explainRevert(e);
    if (hint) Logger.error(hint);
    return false;
  } finally {
    spin.stop();
  }
}

// Per-file outcome plus the cost summary. Only a fully successful run reports ✅.
const reportUploadResult = (infoArr) => {
  let totalCost = 0n, totalChunkCount = 0, totalDataSize = 0;
  let successCount = 0, failedCount = 0;
  for (const file of infoArr) {
    // Gas already burned (and chunks already written) before a failure is still spent:
    // always count it, so "失败文件已消耗的 gas 也计入其中" holds.
    totalCost += file.totalCost;
    totalChunkCount += file.totalUploadCount;
    totalDataSize += file.totalUploadSize;
    if (file.currentSuccessIndex < 0 || file.totalChunkCount > file.currentSuccessIndex + 1) {
      failedCount++;
    } else {
      successCount++;
    }
  }

  Logger.log('');
  if (failedCount === 0) {
    Logger.success(`文件总数：${successCount}`);
    Logger.success(`已上传 chunk 总数：${totalChunkCount}`);
    Logger.success(`已上传数据总量：${totalDataSize} KB`);
    Logger.success(`总费用：${ethers.formatEther(totalCost)} ETH`);
    return;
  }
  // The failing file's error is reported once by the caller; keep this to one summary.
  Logger.error(`上传结果：成功 ${successCount} 个 / 失败 ${failedCount} 个（共 ${infoArr.length} 个文件）。`);
  Logger.info(`已花费 chunk 总数：${totalChunkCount}`);
  Logger.info(`已上传数据总量：${totalDataSize} KB`);
  Logger.info(`已花费：${ethers.formatEther(totalCost)} ETH（失败文件已消耗的 gas 也计入其中）`);
};

const upload = async (uploader, path, gasFee, batchFetchLimit) => {
  try {
    const infoArr = await uploader.upload(path, gasFee, batchFetchLimit);
    Logger.log('');
    reportUploadResult(infoArr);
  } catch (e) {
    // Report the failure to the shell instead of exiting 0.
    process.exitCode = 1;
    // Files that ran before the failure still burned gas; show what was spent.
    if (Array.isArray(e?.results) && e.results.length > 0) {
      Logger.log('');
      reportUploadResult(e.results);
    }
    // stableRetry wraps the original error, so inspect the whole cause chain.
    const errText = `${e?.code ?? ''} ${e?.cause?.code ?? ''} ${e?.message ?? ''} ${e?.cause?.message ?? ''} ${e?.error?.message ?? ''}`;
    if (errText.includes("REPLACEMENT_UNDERPRICED") || /replacement fee too low|replacement transaction underpriced/i.test(errText)) {
      // replace error
      Logger.multi([
        { color: 'error', text: '❕️ 检测到该钱包仍有待处理的交易。\n' },
        { color: 'error', text: "由于 gas 竞价过低，替换交易无法覆盖队列中的交易。\n" },
        { color: 'error', text: "👉 请提高 " },
        { color: 'success', text: "--fee <wei> " },
        { color: 'error', text: "和/或 " },
        { color: 'success', text: "--priorityFee <wei>" },
        { color: 'error', text: " 的取值后重新执行命令（替换交易的竞价需比队列中的交易高出约 10% 以上）。\n" }
      ]);
    } else {
      const message = e?.message || String(e);
      const length = message.length;
      const detail = length > 500 ? (message.substring(0, 245) + " ... " + message.substring(length - 245, length)) : message;
      // The uploader already printed this error (with the file name) through its onFail callback.
      if (!e?.reported) {
        Logger.error(e?.value ? `${e.value}：${detail}` : detail);
      }
      const hint = explainRevert(e);
      if (hint) Logger.error(hint);
      Logger.error(`执行失败，请根据上面的错误信息调整后重试。`);
    }
  }
};

const getHandler = async (domain, rpc, chainId, isBr = true) => {
  const handler = await getWebHandler(domain, rpc, chainId, CHAIN_ID_DEFAULT, isBr);
  if (handler && !handler?.providerUrl || parseInt(handler?.address) <= 0) {
    return null;
  }
  return handler;
};
// **** internal function ****

module.exports.chainlist = chainlist;
module.exports.upload = estimateAndUpload;
module.exports.create = createDirectory;
module.exports.register = register;
module.exports.remove = remove;
module.exports.setDefault = setDefault;
module.exports.download = download;
