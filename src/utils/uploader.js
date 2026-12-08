const { from, mergeMap, concatMap } = require('rxjs');
const fs = require('fs');
const {
    MAX_CHUNKS,
    DEFAULT_MAX_CHUNK_SIZE_KB,
    toChunkSizeBytes
} = require("gethstorage-sdk");
const {NodeFile} = require("gethstorage-sdk/file");

const { recursiveFiles, createSDK } = require('./utils');
const { Logger } = require('./log');

// The "skipped empty files" warning is emitted from #nonEmptyFiles, which both
// estimateCost() and upload() call for the same path. Guard it process-wide so
// a single run (e.g. `gethfs -e ...`) prints it only once.
let emptyFilesWarningShown = false;

class UploadError extends Error {
    constructor(message, value) {
        super(message);
        this.name = "UploadError";
        this.value = value;
    }
}

class Uploader {
    #flatDirectory;
    #chunkSizeKB;
    #chunkDataSize;
    #maxChunkCount;

    static async create(pk, rpc, contractAddress, chunkSizeKB, maxChunkCount) {
        const uploader = new Uploader();
        const status = await uploader.#init(pk, rpc, contractAddress, chunkSizeKB, maxChunkCount);
        if (status) {
            return uploader;
        }
        return null;
    }

    async #init(pk, rpc, contractAddress, chunkSizeKB, maxChunkCount) {
        this.#chunkSizeKB = chunkSizeKB || DEFAULT_MAX_CHUNK_SIZE_KB;
        this.#chunkDataSize = toChunkSizeBytes(this.#chunkSizeKB);
        this.#maxChunkCount = maxChunkCount || MAX_CHUNKS;
        this.#flatDirectory = await createSDK(rpc, pk, contractAddress);
        if (!this.#flatDirectory) {
            return false;
        }
        return true;
    }

    async #fetchFileDataBatch(fileBatch) {
        const keys = fileBatch.map(file => file.name);
        const fileHashArr = await this.#flatDirectory.fetchHashes(keys, this.#maxChunkCount);
        return fileBatch.map(file => {
            file.chunkHashes = fileHashArr[file.name];
            return file;
        })
    }

    #getFileChunkCount(fileSize) {
        // Keep the chunking rule consistent with the SDK
        if (fileSize > this.#chunkDataSize) {
            // Data needs to be sliced if the file is larger than the chunk data size
            return Math.ceil(fileSize / this.#chunkDataSize);
        }
        return 1;
    }

    *#groupFiles(files) {
        let batch = [];
        let totalChunks = 0;
        for (const file of files) {
            batch.push(file);
            totalChunks += this.#getFileChunkCount(file.size);
            if (totalChunks >= this.#maxChunkCount) {
                yield batch;
                batch = [];
                totalChunks = 0;
            }
        }
        if (batch.length > 0) {
            yield batch;
        }
    }

    // Empty files carry no chunks: the SDK rejects them, and counting them as
    // failures would fail an entire directory over a stray .gitkeep.
    #nonEmptyFiles(path) {
        const all = recursiveFiles(path, '');
        // lstat, not stat: recursiveFiles() skips symlinks, so a symlink passed
        // directly yields an empty pool and must be reported as such rather than
        // as an empty directory.
        const entryStat = fs.lstatSync(path);
        if (all.length === 0) {
            if (entryStat.isSymbolicLink()) {
                throw new Error(`该路径是符号链接，已跳过，没有可上传的内容：${path}`);
            }
            throw new Error(`目录中没有可上传的文件：${path}`);
        }
        // A single 0-byte file is not an empty directory: keep the wording exact.
        const isSingleFile = entryStat.isFile();
        const files = all.filter(file => file.size > 0);
        if (files.length === 0) {
            throw new Error(isSingleFile
                ? `文件为空，没有可上传的内容：${path}`
                : `目录中没有可上传的非空文件：${path}`);
        }
        if (files.length !== all.length && !emptyFilesWarningShown) {
            emptyFilesWarningShown = true;
            Logger.warning(`已跳过 ${all.length - files.length} 个空文件。`);
        }
        return files;
    }

    // estimate cost
    async estimateCost(spin, path, gasFee, threadPoolSize) {
        let totalFileCount = 0;
        let totalStorageCost = 0n;
        let totalGasCost = 0n;
        // Cost and time estimates share this single directory scan.
        const files = this.#nonEmptyFiles(path);
        const transactionCount = files.reduce((count, file) => {
            return count + this.#getFileChunkCount(file.size);
        }, 0);
        return new Promise((resolve, reject) => {
            from(this.#groupFiles(files)) // Pack files into n groups
                .pipe(
                    mergeMap(fileBatch => this.#fetchFileDataBatch(fileBatch), threadPoolSize),
                    mergeMap(files => from(files)), // Split a group of files into a single emission
                    mergeMap(info => this.#estimate(info, gasFee), threadPoolSize)
                )
                .subscribe({
                    next: (cost) => {
                        totalFileCount++;
                        totalStorageCost += cost.storageCost;
                        totalGasCost += cost.gasCost;
                        spin.text = `成本估算进度：${Math.ceil(totalFileCount / files.length * 100)}%`;
                    },
                    error: (error) => { reject(error) },
                    complete: () => {
                        resolve({
                            totalFileCount,
                            totalStorageCost,
                            totalGasCost,
                            transactionCount,
                        });
                    }
                });
        });
    }

    async #estimate(fileInfo, gasFee) {
        try {
            const {path, name, chunkHashes} = fileInfo;
            const file = new NodeFile(path);
            return await this.#flatDirectory.estimateCost({
                key: name,
                content: file,
                chunkHashes: chunkHashes,
                maxFeePerGas: gasFee.maxFeePerGas,
                maxPriorityFeePerGas: gasFee.maxPriorityFeePerGas,
                gasIncrease: gasFee.gasIncrease,
                maxChunkSize: this.#chunkSizeKB,
                maxChunks: this.#maxChunkCount
            });
        } catch (e) {
            throw new UploadError(e.message, fileInfo.name);
        }
    }


    // upload
    async upload(path, gasFee, batchFetchLimit) {
        const results = [];
        // Execution
        const files = this.#nonEmptyFiles(path);
        return new Promise((resolve, reject) => {
            from(this.#groupFiles(files))
                .pipe(
                    mergeMap(fileBatch => this.#fetchFileDataBatch(fileBatch), batchFetchLimit),
                    mergeMap(files => from(files)),
                    // Strictly sequential: a file's chunk transactions must all confirm
                    // before the next file starts uploading.
                    concatMap(info => this.#upload(info, gasFee))
                )
                .subscribe({
                    next: (info) => { results.push(info); },
                    error: (error) => { reject(error); },
                    complete: () => {
                        // The SDK reports failures through onFail only and never rejects,
                        // so a failed file must surface as an UploadError here; otherwise
                        // the caller's error handling is unreachable.
                        const failed = results.find(info => info.uploadError !== undefined);
                        if (failed) {
                            const error = new UploadError(failed.uploadError, failed.fileName);
                            error.results = results;
                            error.reported = true;
                            reject(error);
                            return;
                        }
                        resolve(results);
                    }
                });
        });
    }

    async #upload(fileInfo, gasFee) {
        const {path, name, chunkHashes} = fileInfo;

        let totalChunkCount = 0;
        let currentSuccessIndex = -1;
        let totalUploadCount = 0;
        let totalUploadSize = 0;
        let totalCost = 0n;
        let uploadError;

        const callback = {
            onProgress: (progress, count, isChange) => {
                const indexArr = [];
                for (let i = currentSuccessIndex + 1; i <= progress; i++) {
                    indexArr.push(i);
                }
                if (isChange) {
                    Logger.log(`FlatDirectory：${name} 的 chunk ${indexArr.join(',')} 已上传。`);
                } else {
                    Logger.log(`FlatDirectory：${name} 的 chunk ${indexArr.join(',')} 未发生变化。`);
                }
                currentSuccessIndex = progress;
                totalChunkCount = count;
            },
            onFail: (e) => {
                if (uploadError === undefined) uploadError = e.message;
                const length = e.message.length;
                const detail = length > 500 ? (e.message.substring(0, 245) + " ... " + e.message.substring(length - 245, length)) : e.message;
                Logger.error(`FlatDirectory：${name} 上传出错：${detail}`);
            },
            onFinish: (chunks, size, cost) => {
                totalUploadCount = chunks;
                totalUploadSize = size;
                totalCost = cost;
                const skipped = totalChunkCount - chunks;
                if (skipped > 0 && currentSuccessIndex === totalChunkCount - 1) {
                    Logger.log(`FlatDirectory：${name} 的 ${skipped}/${totalChunkCount} 个 chunk 已存在于链上，已跳过。`);
                }
            }
        };

        const file = new NodeFile(path);
        try {
            await this.#flatDirectory.upload({
                key: name,
                content: file,
                chunkHashes: chunkHashes,
                maxFeePerGas: gasFee.maxFeePerGas,
                maxPriorityFeePerGas: gasFee.maxPriorityFeePerGas,
                gasIncrease: gasFee.gasIncrease,
                maxChunkSize: this.#chunkSizeKB,
                maxChunks: this.#maxChunkCount,
                callback: callback
            });
        } catch (e) {
            throw new UploadError(e.message, name);
        }
        return {
            fileName: name,
            totalChunkCount: totalChunkCount,
            currentSuccessIndex: currentSuccessIndex,
            totalUploadCount: totalUploadCount,
            totalUploadSize: totalUploadSize / 1024,
            totalCost: totalCost,
            uploadError: uploadError,
        };
    }
}

module.exports = {
    Uploader
}
