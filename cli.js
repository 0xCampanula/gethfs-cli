#!/usr/bin/env node
const { program } = require('commander');

// Commander 自动生成的英文标题：按行首匹配替换为中文，命令名与选项名保持不变。
const HELP_LABELS = [
    [/^Usage:/gm, '用法：'],
    [/^Options:/gm, '选项：'],
    [/^Commands:/gm, '命令：'],
    [/^Global Options:/gm, '全局选项：'],
];

const localizeHelp = (command) => {
    const helpInformation = command.helpInformation.bind(command);
    command.helpInformation = () => HELP_LABELS.reduce(
        (text, [pattern, label]) => text.replace(pattern, label),
        helpInformation()
    );
};

program
    .version(require('./package.json').version, '-v, --version', '显示版本号')
    .helpOption('-h, --help', '显示帮助信息')
    .addHelpCommand('help [command]', '显示指定命令的帮助信息');

// Commander 自动生成的英文报错：仅替换文案，退出码仍由 Commander 决定。
const ERROR_LABELS = [
    [/^error: /, '错误：'],
    [/unknown command '([^']*)'/, "未知命令 '$1'"],
    [/unknown option '([^']*)'/, "未知选项 '$1'"],
    [/option '([^']*)' argument missing/, "选项 '$1' 缺少参数值"],
    [/missing required argument '([^']*)'/, "缺少必需参数 '$1'"],
];

program.configureOutput({
    outputError: (str, write) => write(ERROR_LABELS.reduce(
        (text, [pattern, label]) => text.replace(pattern, label),
        str
    ))
});

const { chainlist, create, register, upload, remove, setDefault, download } = require("./src");
const { MAX_CHUNKS, DEFAULT_MAX_CHUNK_SIZE_KB } = require("gethstorage-sdk");

program
    .option('-p, --privateKey [privateKey]', '私钥')
    .option('--address [address]', 'FlatDirectory 合约地址')
    .option('-f, --file [file]', '上传文件路径/名称')
    .option('--chainId [chainId]', '链 ID')
    .option('--rpc [rpc]', '节点 RPC 地址')
    .option('--threadPoolSize [threadPoolSize]', '线程池大小（用于估算与数据拉取并发，分块交易始终逐笔发送）')
    .option('-e, --estimate [estimate]', '估算 Gas 成本与上传时间')
    .option('--fee <fee>', '自定义上传交易每单位 gas 最高费用，单位 wei（EIP-1559）。默认：节点 base fee × 1.2 + 优先费')
    .option('--priorityFee <priorityFee>', '自定义上传交易每单位 gas 最高优先费，单位 wei（EIP-1559）。默认：各链静态最低优先费（Manta Pacific 2000 wei，其他及未配置链 125 wei）')
    .option('--gasPrice <gasPrice>', '自定义 gas 价格，单位 wei（适用于无 EIP-1559 的 legacy 链，如 BNB Chain）')
    .option('--gasIncrease <gasIncrease>', 'base fee 倍数，百分比整数（120 表示 1.2 倍）。默认：120，取值需不小于 100')
    .option('-s, --size [size]', `每个 calldata 分块的数据大小，单位 KB（仅 calldata 上传）。默认：${DEFAULT_MAX_CHUNK_SIZE_KB}`)
    .option('--maxChunks [maxChunks]', `单次请求最大分块数。默认：${MAX_CHUNKS}`);

program
    .command('chainlist')
    .description('以表格列出支持的区块链名称、短链名与链 ID')
    .action(async function () {
        return chainlist();
    });

program
    .command('create')
    .description('部署 FlatDirectory 合约')
    .option('-p, --privateKey <privateKey>', '私钥')
    .option('--chainId [chainId]', '链 ID')
    .option('--rpc [rpc]', '节点 RPC 地址')
    .action(async function () {
        const opts = {...program.opts(), ...this.opts()};
        return await create(opts.privateKey, opts.chainId, opts.rpc);
    });

program
    .command('register')
    .description('注册 ENS 域名，将其 contentcontract 记录指向 FlatDirectory 合约')
    .option('-p, --privateKey <privateKey>', '私钥')
    .option('--address <address>', 'FlatDirectory 合约地址')
    .option('--domain <domain>', 'ENS 域名全称，如 abc.eth（支持子域名 sub.abc.eth）')
    .option('--chainId [chainId]', '链 ID')
    .option('--rpc [rpc]', '节点 RPC 地址')
    .option('--fee <fee>', '自定义注册交易每单位 gas 最高费用，单位 wei（EIP-1559）')
    .option('--priorityFee <priorityFee>', '自定义注册交易每单位 gas 最高优先费，单位 wei（EIP-1559）')
    .option('--gasPrice <gasPrice>', '自定义 gas 价格，单位 wei（适用于无 EIP-1559 的 legacy 链）')
    .option('--gasIncrease <gasIncrease>', 'base fee 倍数，百分比整数（120 表示 1.2 倍）。默认：120，取值需不小于 100')
    .action(async function () {
        const opts = {...program.opts(), ...this.opts()};
        return await register(opts.privateKey, opts.address, opts.domain, opts.chainId, opts.rpc, opts.fee, opts.priorityFee, opts.gasPrice, opts.gasIncrease);
    });

program
    .command('default')
    .description('设置默认文件')
    .option('-p, --privateKey <privateKey>', '私钥')
    .option('--address <address>', 'FlatDirectory 合约地址')
    .option('-f, --file <file>', '文件名称')
    .option('--chainId [chainId]', '链 ID')
    .option('--rpc [rpc]', '节点 RPC 地址')
    .action(async function () {
        const opts = {...program.opts(), ...this.opts()};
        return await setDefault(opts.privateKey, opts.address, opts.file, opts.rpc, opts.chainId);
    });

program
    .command('remove')
    .description('删除文件')
    .option('-p, --privateKey <privateKey>', '私钥')
    .option('--address <address>', 'FlatDirectory 合约地址')
    .option('-f, --file <file>', '文件名称')
    .option('--chainId [chainId]', '链 ID')
    .option('--rpc [rpc]', '节点 RPC 地址')
    .action(async function () {
        const opts = {...program.opts(), ...this.opts()};
        return await remove(opts.privateKey, opts.address, opts.file, opts.rpc, opts.chainId);
    });

program
    .command('download')
    .description('下载文件')
    .option('--address <address>', 'FlatDirectory 合约地址')
    .option('-f, --file <file>', '文件名称')
    .option('--chainId [chainId]', '链 ID')
    .option('--rpc [rpc]', '节点 RPC 地址')
    .action(async function () {
        const opts = {...program.opts(), ...this.opts()};
        return await download(opts.address, opts.file, opts.rpc, opts.chainId);
    });

program
    .command('upload')
    .description('上传文件|目录')
    .option('-p, --privateKey <privateKey>', '私钥')
    .option('--address <address>', 'FlatDirectory 合约地址')
    .option('-f, --file <file>', '上传文件|目录路径')
    .option('--chainId [chainId]', '链 ID')
    .option('--rpc [rpc]', '节点 RPC 地址')
    .option('-e, --estimate [estimate]', '估算 Gas 成本与上传时间')
    .option('--threadPoolSize [threadPoolSize]', '线程池大小（用于估算与数据拉取并发，分块交易始终逐笔发送）')
    .option('--fee <fee>', '自定义上传交易每单位 gas 最高费用，单位 wei（EIP-1559）。默认：节点 base fee × 1.2 + 优先费')
    .option('--priorityFee <priorityFee>', '自定义上传交易每单位 gas 最高优先费，单位 wei（EIP-1559）。默认：各链静态最低优先费（Manta Pacific 2000 wei，其他及未配置链 125 wei）')
    .option('--gasPrice <gasPrice>', '自定义 gas 价格，单位 wei（适用于无 EIP-1559 的 legacy 链，如 BNB Chain）')
    .option('--gasIncrease <gasIncrease>', 'base fee 倍数，百分比整数（120 表示 1.2 倍）。默认：120，取值需不小于 100')
    .option('-s, --size [size]', `每个 calldata 分块的数据大小，单位 KB（仅 calldata 上传）。默认：${DEFAULT_MAX_CHUNK_SIZE_KB}`)
    .option('--maxChunks [maxChunks]', `单次请求最大分块数。默认：${MAX_CHUNKS}`)
    .action(async function () {
        const opts = {...program.opts(), ...this.opts()};
        return await upload(opts.privateKey, opts.address, opts.file, opts.rpc, opts.chainId, opts.fee, opts.priorityFee, opts.gasPrice, opts.gasIncrease, opts.threadPoolSize, opts.estimate, opts.size, opts.maxChunks);
    });

// 子命令的 Usage/Options/Commands 标题同样需要中文化。
localizeHelp(program);
program.commands.forEach(localizeHelp);

program.parseAsync(process.argv).catch((e) => {
    // Any rejection that escapes an action must not surface as a raw stack trace.
    const { Logger } = require('./src/utils');
    Logger.error(e?.message || String(e));
    process.exitCode = 1;
});
