import { normalizeEmojiImageDownloadUrl, type EmojiImageInfo, type EmojiImageRecord } from "../domain/emojiImages";

export interface EmojiImageStore {
  beginBatch(): Promise<number>;
  inventory(): Promise<{ images: EmojiImageInfo[]; bytes: number; epoch: number }>;
  get(entry: { name: string; url?: string }): Promise<EmojiImageRecord | undefined>;
  put(record: EmojiImageRecord, epoch: number): Promise<{ stored: boolean; bytes: number }>;
  link(url: string, names: string[], epoch: number): Promise<boolean>;
  prune(keepUrls: string[], epoch: number): Promise<boolean>;
  clear(): Promise<number>;
}

export const EMOJI_IMAGE_DB_NAME = "linuxdoFriendsEmojiImages";
const stores = ["images", "bindings", "meta"];
interface Binding { name: string; url: string }
interface Metadata { key: string; value: number }

export function createEmojiImageStore(factory?: IDBFactory): EmojiImageStore & { getEpoch(): Promise<number> } {
  let opening: Promise<IDBDatabase> | undefined;

  function open(): Promise<IDBDatabase> {
    if (opening) return opening;
    const indexedDb = factory ?? globalThis.indexedDB;
    if (!indexedDb) return Promise.reject(new Error("当前环境不支持 IndexedDB，无法持久保存表情图片。"));
    const pending = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDb.open(EMOJI_IMAGE_DB_NAME, 1);
      let rejected = false;
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("images", { keyPath: "url" });
        db.createObjectStore("bindings", { keyPath: "name" });
        const meta = db.createObjectStore("meta", { keyPath: "key" });
        meta.put({ key: "epoch", value: 0 });
        meta.put({ key: "bytes", value: 0 });
      };
      request.onerror = () => { rejected = true; reject(request.error ?? new Error("表情图片数据库打开失败。")); };
      request.onblocked = () => { rejected = true; reject(new Error("表情图片数据库正在升级，请关闭旧的扩展页面后重试。")); };
      request.onsuccess = () => {
        const db = request.result;
        if (rejected) { db.close(); return; }
        db.onversionchange = () => { db.close(); if (opening === pending) opening = undefined; };
        db.onclose = () => { if (opening === pending) opening = undefined; };
        resolve(db);
      };
    });
    opening = pending;
    void pending.catch(() => { if (opening === pending) opening = undefined; });
    return pending;
  }

  async function transaction<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
    const db = await open();
    const tx = db.transaction(stores, mode);
    const finished = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("表情图片存储事务已取消。"));
    });
    // IDB may abort before the request-level promise has propagated to work().
    void finished.catch(() => undefined);
    try {
      const result = await work(tx);
      await finished;
      return result;
    } catch (error) {
      try { tx.abort(); } catch { /* The transaction may already have aborted. */ }
      await finished.catch(() => undefined);
      throw error;
    }
  }

  async function readNumber(tx: IDBTransaction, key: string): Promise<number> {
    const record = await resultOf<Metadata | undefined>(tx.objectStore("meta").get(key));
    return record?.value ?? 0;
  }

  async function nextEpoch(tx: IDBTransaction): Promise<number> {
    const epoch = await readNumber(tx, "epoch") + 1;
    if (!Number.isSafeInteger(epoch)) throw new Error("表情缓存代次已超出有效范围。");
    await resultOf(tx.objectStore("meta").put({ key: "epoch", value: epoch }));
    return epoch;
  }

  async function writeRecord(tx: IDBTransaction, record: EmojiImageRecord, names: string[], bytes: number): Promise<number> {
    const images = tx.objectStore("images");
    const bindings = tx.objectStore("bindings");
    const previousImage = await resultOf<EmojiImageRecord | undefined>(images.get(record.url));
    const previousBindings = await Promise.all(names.map((name) => resultOf<Binding | undefined>(bindings.get(name))));
    const previousUrls = [...new Set(previousBindings.flatMap((binding) => binding && binding.url !== record.url ? [binding.url] : []))];
    const previousImages = await Promise.all(previousUrls.map((url) => resultOf<EmojiImageRecord | undefined>(images.get(url))));
    const movingNames = new Set(names);
    const totalBytes = bytes - (previousImage?.byteLength ?? 0) + record.byteLength;
    for (const previous of previousImages) {
      if (!previous) continue;
      const remainingNames = previous.names.filter((name) => !movingNames.has(name));
      // Another name in this batch may still need this URL (including A/B
      // swaps). The controller prunes unreferenced records after the batch.
      await resultOf(images.put({ ...previous, names: remainingNames }));
    }
    const linkedNames = [...new Set([...(previousImage?.names ?? []), ...names])];
    await resultOf(images.put({ ...record, names: linkedNames }));
    for (const name of names) await resultOf(bindings.put({ name, url: record.url }));
    await resultOf(tx.objectStore("meta").put({ key: "bytes", value: totalBytes }));
    return totalBytes;
  }

  return {
    getEpoch: () => transaction("readonly", (tx) => readNumber(tx, "epoch")),
    beginBatch: () => transaction("readwrite", nextEpoch),
    inventory: () => transaction("readonly", async (tx) => {
      const [records, epoch] = await Promise.all([
        resultOf<EmojiImageRecord[]>(tx.objectStore("images").getAll()),
        readNumber(tx, "epoch")
      ]);
      const images = records.map(({ blob: _blob, ...info }) => info);
      return { images, bytes: images.reduce((sum, image) => sum + image.byteLength, 0), epoch };
    }),
    get: (entry) => transaction("readonly", async (tx) => {
      if (entry.url) {
        let url: string | undefined;
        try { url = normalizeEmojiImageDownloadUrl(entry.url); } catch { /* A last-good image can still be used by name. */ }
        if (url) {
          const current = await resultOf<EmojiImageRecord | undefined>(tx.objectStore("images").get(url));
          if (current) return current;
        }
      }
      const binding = await resultOf<Binding | undefined>(tx.objectStore("bindings").get(entry.name));
      return binding ? resultOf<EmojiImageRecord | undefined>(tx.objectStore("images").get(binding.url)) : undefined;
    }),
    put: async (input, epoch) => {
      const record = normalizeRecord(input);
      return transaction("readwrite", async (tx) => {
        const [currentEpoch, bytes] = await Promise.all([readNumber(tx, "epoch"), readNumber(tx, "bytes")]);
        if (currentEpoch !== epoch) return { stored: false, bytes };
        return { stored: true, bytes: await writeRecord(tx, record, record.names, bytes) };
      });
    },
    link: async (inputUrl, inputNames, epoch) => {
      const url = normalizeEmojiImageDownloadUrl(inputUrl);
      const names = normalizeNames(inputNames);
      return transaction("readwrite", async (tx) => {
        if (await readNumber(tx, "epoch") !== epoch) return false;
        const image = await resultOf<EmojiImageRecord | undefined>(tx.objectStore("images").get(url));
        if (!image) return false;
        await writeRecord(tx, image, names, await readNumber(tx, "bytes"));
        return true;
      });
    },
    prune: async (keepUrls, epoch) => {
      const keep = new Set(keepUrls.map(normalizeEmojiImageDownloadUrl));
      return transaction("readwrite", async (tx) => {
        if (await readNumber(tx, "epoch") !== epoch) return false;
        const images = tx.objectStore("images");
        const records = await resultOf<EmojiImageRecord[]>(images.getAll());
        let bytes = await readNumber(tx, "bytes");
        for (const image of records) {
          if (image.names.length || keep.has(image.url)) continue;
          await resultOf(images.delete(image.url));
          bytes -= image.byteLength;
        }
        await resultOf(tx.objectStore("meta").put({ key: "bytes", value: bytes }));
        return true;
      });
    },
    clear: () => transaction("readwrite", async (tx) => {
      const epoch = await nextEpoch(tx);
      await Promise.all([
        resultOf(tx.objectStore("images").clear()),
        resultOf(tx.objectStore("bindings").clear()),
        resultOf(tx.objectStore("meta").put({ key: "bytes", value: 0 }))
      ]);
      return epoch;
    })
  };
}

function resultOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("表情图片存储请求失败。"));
  });
}

function normalizeRecord(record: EmojiImageRecord): EmojiImageRecord {
  const url = normalizeEmojiImageDownloadUrl(record.url);
  if (!record.blob || typeof record.blob.slice !== "function" || !Number.isSafeInteger(record.blob.size) || record.blob.size <= 0) {
    throw new Error("表情图片必须是非空 Blob。");
  }
  if (!/^image\/(png|jpeg|gif|webp|avif)$/.test(record.contentType)) throw new Error("表情图片类型不受支持。");
  if (!Number.isFinite(Date.parse(record.cachedAt))) throw new Error("表情图片缓存时间无效。");
  return { ...record, url, byteLength: record.blob.size, names: normalizeNames(record.names) };
}

function normalizeNames(names: string[]): string[] {
  if (!Array.isArray(names) || names.some((name) => typeof name !== "string" || !name.trim())) throw new Error("表情名称无效。");
  return [...new Set(names)];
}

export const emojiImageStore = createEmojiImageStore();
