# gethfs-cli

## 安装
### 全局安装
```bash
npm install -g gethfs-cli
```

安装完成后，可以用下面的命令上传文件或目录：
```
gethfs-cli upload --file <directory|file> --address <address> --privateKey <private-key> --chainId [chain-id]
```

### 本地安装
```bash
npm install gethfs-cli
```

安装后通过 npx 运行：
```
npx gethfs-cli upload --file <directory|file> --address <address> --privateKey <private-key> --chainId [chain-id]
```
<br/>


## 命令参数
| 短参数 | 完整参数         | 说明                                                                                                    |
|--------|------------------|---------------------------------------------------------------------------------------------------------|
| -p     | --privateKey     | 私钥                                                                                                    |
|        | --address        | 合约地址 / 域名                                                                                         |
| -f     | --file           | 上传文件路径 / 文件名                                                                                   |
|        | --chainId        | 链 ID                                                                                                   |
|        | --rpc            | 节点 RPC 地址                                                                                           |
|        | --fee            | 自定义上传交易每单位 gas 的最高费用，单位 wei（EIP-1559）。默认：`1.1 × 当前区块 base fee + 优先费`      |
|        | --priorityFee    | 自定义上传交易每单位 gas 的最高优先费，单位 wei（EIP-1559）。默认：各链静态最低优先费（Manta Pacific 为 `2000` wei，其余及未列出的链为 `100` wei） |
|        | --gasPrice       | 无 EIP-1559 的 legacy 链（如 BNB Chain）使用的自定义 gas 价格，单位 wei                                  |
|        | --threadPoolSize | 估算成本与拉取数据时的并发数（分块交易始终逐笔发送），默认值：<br/>QuarkChain L2：`15`<br/>其他：`6`      |
| -e     | --estimate       | 估算 gas 成本与上传时间                                                                                 |
| -s     | --size           | 每个 calldata 分块的数据大小，单位 KB，默认值：`64`                                                     |
|        | --maxChunks      | 单次请求的最大分块数，默认值：`100`                                                                     |
| -v     | --version        | CLI 版本                                                                                                |
 <br/>


## 支持的区块链
短链名以 [chainlist.wtf](https://chainlist.wtf/) 为准；chainlist 中以大写字母开头的条目在此统一转为小写（`Fuji` -> `fuji`，`PentagonChain` -> `pentagonchain`）。
| 区块链名称                 | 短链名 / 链 ID                |
|----------------------------|-------------------------------|
| Ethereum Mainnet           | eth / 1                       | 
| OP Mainnet                 | oeth / 10                     | 
| BNB Smart Chain            | bnb / 56                      | 
| BNB Smart Chain Testnet    | bnbt / 97                     | 
| Gnosis                     | gno / 100                     | 
| Polygon Mainnet            | pol / 137                     | 
| Manta Pacific Mainnet      | manta / 169                   | 
| Lens                       | lens / 232                    | 
| zkSync Mainnet             | zksync / 324                  | 
| AppChain                   | appchain / 466                | 
| World Chain                | wc / 480                      | 
| River                      | river / 550                   | 
| Conflux eSpace             | cfx / 1030                    | 
| Metis Andromeda Mainnet    | metis-andromeda / 1088        | 
| PlayBlock                  | playblock / 1829              | 
| Soneium                    | soneium / 1868                | 
| Whitechain                 | wch / 1875                    | 
| Ronin Mainnet              | ron / 2020                    | 
| Pentagon Chain             | pentagonchain / 3344          | 
| Funki                      | funki / 33979                 | 
| ADI Chain                  | adi / 36900                   | 
| Arbitrum One               | arb1 / 42161                  | 
| Avalanche Fuji Testnet     | fuji / 43113                  | 
| Avalanche C-Chain          | avax / 43114                  | 
| MegaETH Mainnet            | megaeth / 4326                | 
| Mantle                     | mantle / 5000                 | 
| Base                       | base / 8453                   | 
| Linea                      | linea / 59144                 | 
| Pepe Unchained V2          | pepuv2 / 97741                | 
| QuarkChain L2 Mainnet      | qkc-l2 / 100011               |
| Facet                      | facet / 1027303               |
| Sepolia Testnet            | sep / 11155111                | 
| Taiko                      | tko-mainnet / 167000          | 
| Lightlink Phoenix Mainnet  | lightlink_phoenix / 1890      | 
| Xai Mainnet                | xai / 660279                  | 
 

## 使用
### 列出支持的区块链
```
gethfs-cli chainlist
```
以表格形式输出支持的区块链名称、短链名与链 ID。

### 支持 EIP-3770 地址
```
Ethereum
    eth:<name|address>
Sepolia
    sep:<name|address>
...    
```
##### 示例
```
Ethereum
    eth:ens.eth
Sepolia
    sep:0x1825...2388
...
```
<br/>


### 部署 FlatDirectory 合约
未指定网络时默认使用 Ethereum，否则需要用 `--chainId` 指定。如果目标网络不在内置列表中，还需提供 `--rpc`。
```
gethfs-cli create --privateKey <private-key> --chainId [chain-id] --rpc [rpc]

// 输出：合约地址
```
##### 示例
```
gethfs-cli create --privateKey 0x32...
gethfs-cli create --privateKey 0x32... --chainId 11155111
gethfs-cli create --privateKey 0x32... --rpc https://rpc.ankr.com/eth
```
<br/>


### 注册 ENS 域名
通过域名的 resolver 写入 `contentcontract` 文本记录（ERC-6821），把 ENS 域名绑定到 FlatDirectory 合约。必须输入完整域名，如 `abc.eth`；支持子域名，如 `sub.abc.eth`。域名必须已由所给私钥对应的地址持有（或该地址已被授权修改），且其 resolver 需支持 `setText`。ENS 仅在 Ethereum 主网和 Sepolia 可用。
```
gethfs-cli register --privateKey <private-key> --address <contract-address> --domain <ens-name> --chainId [chain-id] --rpc [rpc]
```
##### 示例
```
gethfs-cli register --privateKey 0x32... --address 0x1825...2388 --domain abc.eth
gethfs-cli register --privateKey 0x32... --address 0x1825...2388 --domain sub.abc.eth --chainId 11155111
```
<br/>


### 上传文件
通过 calldata 上传文件。<br/>
使用 `--estimate` 时，会同时估算 gas 成本与上传时间。单个文件的估算时间（秒）为 `(floor(文件大小 / calldata 分块大小) + 1) × 区块时间`；目录的估算结果为所有文件之和。区块时间为 35 条内置网络的硬编码近似值，实际耗时受网络状况影响。<br/>
如果希望用域名代替 FlatDirectory 地址，需要先用 `register` 把域名指向该 FlatDirectory 地址。详见[这里](https://docs.web3url.io/tutorials-on-ethstorage-early-testnet/bind-domain-names-to-your-flatdirectory)。
```
gethfs-cli upload --file <file|directory> --address <address> --privateKey <private-key> --chainId [chain-id] --rpc [rpc] --fee [max-fee-per-gas-in-wei] --priorityFee [max-priority-fee-per-gas-in-wei] --gasPrice [gas-price-in-wei] --estimate [estimate-gas] --threadPoolSize [thread-pool-size]
```
##### 示例
```
FlatDirectory 地址
  gethfs-cli upload --file index.html --address sep:0x1825...2388 --privateKey 0x32...
  gethfs-cli upload --file index.html --address 0x1825...2388 --privateKey 0x32... --chainId 11155111
  gethfs-cli upload --file index.html --address 0x1825...2388 --privateKey 0x32... --rpc https://rpc.xxx --fee 30000000000 --priorityFee 1500000000
  gethfs-cli upload --file index.html --address 0x1825...2388 --privateKey 0x32... --rpc https://rpc.xxx --threadPoolSize 12
  gethfs-cli upload --file index.html --address 0x1825...2388 --privateKey 0x32... --rpc https://rpc.xxx --estimate
ENS 域名
  gethfs-cli upload --file dist --address eth:ens.eth --privateKey 0x32... --rpc https://rpc.ankr.com/eth
```
<br/>


### 设置 FlatDirectory 默认入口
```
gethfs-cli default --address <address|domain> --file <file-name> --privateKey <private-key> --chainId [chain-id] --rpc [rpc]
```
##### 示例
```
FlatDirectory 地址
  gethfs-cli default --address sep:0x1825...2388 --file index.html --privateKey 0x32...
  gethfs-cli default --address 0x1825...2388 --file index.html --privateKey 0x32... --chainId 11155111
  gethfs-cli default --address 0x1825...2388 --file index.html --privateKey 0x32... --rpc https://rpc.xxx
ENS 域名
  gethfs-cli default --address eth:ens.eth --file index.html --privateKey 0x32... --rpc https://rpc.ankr.com/eth
```
<br/>


### 下载文件
```
gethfs-cli download --address <address|domain> --file <fileName> --chainId [chain-id] --rpc [rpc]
```
##### 示例
```
FlatDirectory 地址
  gethfs-cli download --address sep:0x1825...2388 --file index.html
  gethfs-cli download --address 0x1825...2388 --file index.html --chainId 11155111
  gethfs-cli download --address 0x1825...2388 --file index.html --rpc https://rpc.xxx
ENS 域名
  gethfs-cli download --address eth:ens.eth --file home.vue
```
<br/>


### 删除文件
```
gethfs-cli remove --address <address|domain> --file <file-name> --privateKey <private-key> --rpc [rpc] --chainId [chain-id]
```
##### 示例
```
FlatDirectory 地址
  gethfs-cli remove --address sep:0x1825...2388 --file index.html --privateKey 0x32...
  gethfs-cli remove --address 0x1825...2388 --file index.html --privateKey 0x32... --chainId 11155111
  gethfs-cli remove --address 0x1825...2388 --file index.html --privateKey 0x32... --rpc https://rpc.xxx
ENS 域名
  gethfs-cli remove --address eth:ens.eth --file home.vue --privateKey 0x32...
```
<br/>

### 仓库
[Github 仓库](https://github.com/ethstorage/ethfs-cli/)
