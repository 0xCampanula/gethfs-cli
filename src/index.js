const fs = require('fs');
const path = require('path');
const ora = require("ora");
const readline = require('readline');
const { FlatDirectory, MAX_CHUNKS, DEFAULT_MAX_CHUNK_SIZE_KB, FlatDirectoryAbi, utils } = require("gethstorage-sdk");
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
  createSDK
} = require('./utils');

const color = require('colors-cli/safe');
const error = color.red.bold;

// 中文字符在终端占两列，按显示宽度计算才能让表格列对齐。
const charWidth = (char) => (/[\u1100-\u115F\u2E80-\uA4CF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(char) ? 2 : 1);
const displayWidth = (text) => [...text].reduce((width, char) => width + charWidth(char), 0);
const padEndByWidth = (text, width) => text + ' '.repeat(Math.max(0, width - displayWidth(text)));
const padStartByWidth = (text, width) => ' '.repeat(Math.max(0, width - displayWidth(text))) + text;

const chainlist = () => {
  const rows = Object.keys(NETWORK_MAPPING)
    .map((shortName) => {
      const chainId = NETWORK_MAPPING[shortName];
      return { name: CHAIN_NAMES[chainId] || 'Unknown', shortName, chainId };
    })
    .sort((a, b) => a.chainId - b.chainId);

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

// Build the SDK gas fee options from CLI values; null means invalid input.
const resolveGasFeeOptions = (maxFeePerGas, maxPriorityFeePerGas, gasPrice) => {
  const gasFee = {};
  const fee = parseWei('maxFeePerGas', maxFeePerGas);
  if (fee === null) return null;
  if (fee !== undefined) gasFee.maxFeePerGas = fee;
  const tip = parseWei('maxPriorityFeePerGas', maxPriorityFeePerGas);
  if (tip === null) return null;
  if (tip !== undefined) gasFee.maxPriorityFeePerGas = tip;
  const legacy = parseWei('gasPrice', gasPrice);
  if (legacy === null) return null;
  if (legacy !== undefined) gasFee.gasPrice = legacy;
  if (gasFee.gasPrice !== undefined && (gasFee.maxFeePerGas !== undefined || gasFee.maxPriorityFeePerGas !== undefined)) {
    Logger.error("gas fee 参数冲突：--gasPrice 不能与 --fee/--priorityFee 同时使用。");
    return null;
  }
  return gasFee;
};

// **** external function ****
const createDirectory = async (key, chainId, rpc) => {
  if (!isPrivateKey(key)) {
    Logger.error("私钥无效。");
    return;
  }

  // get chain id
  if (chainId) {
    chainId = Number(chainId);
    const rpcChainId = await getChainIdByRpc(rpc);
    if (rpcChainId && rpcChainId !== chainId) {
      Logger.error(`chainId 冲突：参数传入 ${chainId}，RPC 返回 ${rpcChainId}。`);
      return;
    }
  } else if (rpc) {
    chainId = await getChainIdByRpc(rpc);
  } else {
    chainId = CHAIN_ID_DEFAULT;
  }

  // get rpc
  const providerUrl = rpc || PROVIDER_URLS[chainId];
  if (!providerUrl) {
    Logger.error("该网络必须指定 RPC，请传入 --rpc 后重试。");
    return;
  }

  Logger.info(`使用的 chainId：${chainId}`);
  Logger.info(`使用的 RPC 地址：${providerUrl}`);
  Logger.log('');
  const fd = await FlatDirectory.create({
    rpc: providerUrl,
    privateKey: key,
  });
  const address = await fd.deploy();
  if (address) Logger.success("合约部署成功。");
};

const register = async (key, contractAddress, ensDomain, chainId, rpc, maxFeePerGas, maxPriorityFeePerGas, gasPrice) => {
  if (!isPrivateKey(key)) {
    Logger.error("私钥无效。");
    return;
  }
  const gasFee = resolveGasFeeOptions(maxFeePerGas, maxPriorityFeePerGas, gasPrice);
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

  // get chain id
  if (chainId) {
    chainId = Number(chainId);
    if (!Number.isInteger(chainId)) {
      Logger.error("chainId 无效，仅支持数字形式的 chainId。");
      return;
    }
    const rpcChainId = await getChainIdByRpc(rpc);
    if (rpcChainId && rpcChainId !== chainId) {
      Logger.error(`chainId 冲突：参数传入 ${chainId}，RPC 返回 ${rpcChainId}。`);
      return;
    }
  } else if (rpc) {
    chainId = await getChainIdByRpc(rpc);
  } else {
    chainId = CHAIN_ID_DEFAULT;
  }

  // get rpc
  const providerUrl = rpc || PROVIDER_URLS[chainId];
  if (!providerUrl) {
    Logger.error("该网络必须指定 RPC，请传入 --rpc 后重试。");
    return;
  }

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
  if (status) Logger.success("默认文件设置成功。");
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
  if (status) Logger.success("文件删除成功。");
}

const download = async (domain, fileName, rpc, chainId) => {
  if (!domain) {
    Logger.error("域名或地址无效。");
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

  // appendFileSync is used per chunk; an existing file would be corrupted by appending.
  if (fs.existsSync(savePath)) fs.unlinkSync(savePath);
  fs.mkdirSync(path.dirname(savePath), { recursive: true });

  let downloadedChunks = 0;
  let writtenBytes = 0;
  let downloadFailed = false;
  await fd.download(fileName, {
    onProgress: (progress, count, chunk) => {
      fs.appendFileSync(savePath, chunk);
      downloadedChunks++;
      writtenBytes += chunk.length;
      Logger.log(`下载进度：${progress} / ${count}`);
    },
    onFail: (e) => {
      downloadFailed = true;
      fs.unlink(savePath, () => {});
      Logger.error(`下载失败：${e.message}`);
      process.exitCode = 1;
    },
    onFinish: () => {
      if (downloadFailed) return;
      let onDiskBytes = 0;
      try {
        onDiskBytes = fs.statSync(savePath).size;
      } catch (e) {
        onDiskBytes = 0;
      }
      // The SDK reports completion even for partial writes, so verify what reached disk.
      if (writtenBytes === 0 || downloadedChunks !== chunkCount || onDiskBytes !== writtenBytes) {
        Logger.error(`下载不完整：预期 ${chunkCount} 个 chunk，实际完成 ${downloadedChunks} 个（已写入 ${writtenBytes} 字节，磁盘上 ${onDiskBytes} 字节）。`);
        try {
          fs.unlinkSync(savePath);
        } catch (e) {
          // ignore, the partial file may already be gone
        }
        process.exitCode = 1;
        return;
      }
      Logger.success(`下载完成：${savePath}（${writtenBytes} 字节）`);
    }
  });
}

const estimateAndUpload = async (key, domain, path, rpc, chainId, maxFeePerGas, maxPriorityFeePerGas, gasPrice, threadPoolSize, estimateGas, chunkSize, maxChunkCount) => {
  if (!isPrivateKey(key)) {
    Logger.error("私钥无效。");
    return;
  }
  if (!domain) {
    Logger.error("域名或地址无效。");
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
  // Custom gas fees, in wei: EIP-1559 fields for EIP-1559 chains, gasPrice for legacy
  // chains (e.g. BNB Chain). Integers only; unset values fall back to chain defaults.
  const gasFee = resolveGasFeeOptions(maxFeePerGas, maxPriorityFeePerGas, gasPrice);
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
  chunkSize = chunkSize ? Number(chunkSize) : DEFAULT_MAX_CHUNK_SIZE_KB;
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
    Logger.error("chunk 大小无效，请提供以 KB 为单位的正整数。");
    return;
  }
  maxChunkCount = maxChunkCount ? Number(maxChunkCount) : MAX_CHUNKS;
  if (!Number.isInteger(maxChunkCount) || maxChunkCount <= 0) {
    Logger.error("最大 chunk 数无效，请提供正整数。");
    return;
  }

  const handler = await getHandler(domain, rpc, chainId, false);
  if (!handler) return;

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
  Logger.log('');

  // query total cost
  const uploader = await Uploader.create(key, handler.providerUrl, handler.address, chunkSize, maxChunkCount);
  if (!uploader) {
    process.exit(1);
  }

  if (estimateGas) {
    // get cost
    await estimateCost(uploader, path, gasFee, batchFetchLimit, BLOCK_TIME_SECONDS[handler.chainId]);
    if (!(await answer("是否继续？"))) return;
  }

  // upload
  await upload(uploader, path, gasFee, batchFetchLimit);
  // Preserve the failure code set by upload() instead of always exiting 0.
  process.exit(process.exitCode ?? 0);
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
      const uploadTimeSeconds = uploader.estimateUploadTime(path, blockTimeSeconds);
      Logger.info(`预计上传时间：${error(formatDuration(uploadTimeSeconds))}`);
    } else {
      Logger.info('预计上传时间：无法估算（该链未配置区块时间）。');
    }
    Logger.info(`说明：gas 费用按当前区块的 base fee 估算，实际费用会随网络状况波动。`);
    Logger.info(`说明：上传时间按内置的近似区块时间推算，实际耗时受网络状况影响。`);
  } catch (e) {
    Logger.log('');
    const length = e.message.length;
    Logger.log(length > 400 ? (e.message.substring(0, 200) + " ... " + e.message.substring(length - 190, length)) : e.message);
    Logger.error(e.value ? `gas 估算失败，出错文件：${e.value}` : 'gas 估算失败');
  } finally {
    spin.stop();
  }
}

const upload = async (uploader, path, gasFee, batchFetchLimit) => {
  try {
    const infoArr = await uploader.upload(path, gasFee, batchFetchLimit);
    Logger.log('');
    let totalCost = 0n, totalChunkCount = 0, totalDataSize = 0;
    for (const file of infoArr) {
      if (file.currentSuccessIndex >= 0) {
        totalCost += file.totalCost;
        totalChunkCount += file.totalUploadCount;
        totalDataSize += file.totalUploadSize;
        if (file.totalChunkCount > file.currentSuccessIndex + 1) {
          Logger.error(`${file.fileName} 在第 ${file.currentSuccessIndex + 1} 个 chunk 处上传失败`);
        }
      } else {
        Logger.error(`${file.fileName} 上传失败。`);
      }
    }

    Logger.log('');
    Logger.success(`文件总数：${infoArr.length}`);
    Logger.success(`已上传 chunk 总数：${totalChunkCount}`);
    Logger.success(`已上传数据总量：${totalDataSize} KB`);
    Logger.success(`总费用：${ethers.formatEther(totalCost)} ETH`);
  } catch (e) {
    // Report the failure to the shell instead of exiting 0.
    process.exitCode = 1;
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
      const length = e.message.length;
      Logger.error(length > 500 ? (e.message.substring(0, 245) + " ... " + e.message.substring(length - 245, length)) : e.message);
      if (e.value) Logger.error(`出错文件：${e.value}`);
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
